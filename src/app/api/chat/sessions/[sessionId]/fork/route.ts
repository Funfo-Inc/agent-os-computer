import { NextResponse } from "next/server";

import { canRunAgentById } from "@/lib/agents/run-access";
import { currentTenant } from "@/lib/api/current-tenant";
import {
  forkAnchorMessageId,
  forkRefusalFromRuntime,
  forkSessionRow,
  forkTitle,
  type ChatForkErrorCode,
} from "@/lib/chat/fork";
import { getSessionAccess } from "@/lib/chat/session-access";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MESSAGE_ID_MAX_LENGTH = 200;

function refuse(status: number, error: string, code?: ChatForkErrorCode) {
  return NextResponse.json(
    { error, ...(code ? { code } : {}) },
    { status, headers: NO_STORE },
  );
}

/**
 * Fork a chat: start a new chat with the same agent that begins as a copy of
 * this one, up to the end of the turn of one reply (docs/chat-fork.md).
 *
 *   POST /api/chat/sessions/<sessionId>/fork
 *   { sessionId: <id of the new chat, minted by the browser>,
 *     messageId: <the reply's row id in the transcript>,
 *     title?:    <the new chat's title, in the person's language> }
 *
 * The messages are copied inside the agent computer, where they are stored
 * (`/admin/memory/threads/fork`), and never pass through here. Only the chat's
 * owner may fork it: the copy is stored as theirs, under their own files, so
 * forking someone else's chat would hand a person a lasting copy of a
 * conversation they were only let into.
 *
 * Like a first send, the stored conversation is made before the `chat_sessions`
 * row, so the list never shows a chat with nothing behind it. Sending the same
 * request again returns the fork already made.
 */
export async function POST(
  request: Request,
  ctx: { params: Promise<{ sessionId: string }> },
) {
  const { sessionId } = await ctx.params;
  if (!sessionId || !UUID_RE.test(sessionId)) return refuse(400, "invalid sessionId");

  let body: { sessionId?: unknown; messageId?: unknown; title?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return refuse(400, "invalid JSON body");
  }
  const newSessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  if (!UUID_RE.test(newSessionId) || newSessionId === sessionId) {
    return refuse(400, "sessionId must be a new chat id");
  }
  if (typeof body.messageId !== "string" || body.messageId.length > MESSAGE_ID_MAX_LENGTH) {
    return refuse(400, "messageId is required");
  }
  const throughMessageId = forkAnchorMessageId(body.messageId);
  if (!throughMessageId) {
    // A row the browser made itself: the reply has not reached the stored chat.
    return refuse(409, "this reply is still being saved", "reply_not_saved");
  }

  const tenant = await currentTenant();
  if (!tenant.ok) return refuse(tenant.status, tenant.error);

  const admin = supabaseAdmin();
  const accessResult = await getSessionAccess(admin, {
    sessionId,
    tenantId: tenant.tenantId,
    userId: tenant.userId,
    tenantRole: tenant.role,
  });
  if (!accessResult.ok) return refuse(accessResult.status, accessResult.error);
  const access = accessResult.access;
  // A channel conversation or a run's conversation has no owner, so this also
  // keeps those out: there is nobody a copy of one would belong to.
  if (access.role !== "owner") {
    return refuse(403, "only the person who started this chat can fork it");
  }
  // The fork is a new chat with the agent, so it asks what starting one asks.
  // Without this, someone whose access to the agent was taken away could
  // still make chats with it that they cannot send into.
  const mayRun = await canRunAgentById(tenant.tenantId, access.agentId, tenant.userId, tenant.role);
  if (!mayRun) return refuse(403, "you don't have access to run this agent");

  const source = await admin
    .from("chat_sessions")
    .select("created_at, attachment_ids, delegation")
    .eq("id", sessionId)
    .eq("tenant_id", tenant.tenantId)
    .maybeSingle();
  if (source.error) return refuse(500, source.error.message);
  if (!source.data) return refuse(404, "session not found");

  const title = forkTitle(body.title, access.title);

  // The same request sent twice (a second press, a retry after a timeout):
  // the fork is already there. Any other chat under that id is not ours to
  // touch, whoever's it is.
  const already = await admin
    .from("chat_sessions")
    .select("id, tenant_id, user_id, agent_id, title, last_message_at")
    .eq("id", newSessionId)
    .maybeSingle();
  if (already.error) return refuse(500, already.error.message);
  if (already.data) {
    const same =
      already.data.tenant_id === tenant.tenantId &&
      already.data.user_id === tenant.userId &&
      already.data.agent_id === access.agentId;
    if (!same) return refuse(409, "a chat with this id already exists");
  }

  let upstream: Response;
  try {
    ({ response: upstream } = await tenantRuntimeFetch(
      tenant.tenantId,
      "/admin/memory/threads/fork",
      {
        method: "POST",
        body: JSON.stringify({
          sourceThreadId: sessionId,
          // The owner's own resource: the fork is stored where their other
          // chats with this agent are.
          resourceId: access.memoryResourceId,
          newThreadId: newSessionId,
          throughMessageId,
          title,
        }),
      },
    ));
  } catch (error) {
    return refuse(502, error instanceof Error ? error.message : "agent computer unavailable");
  }
  if (!upstream.ok) {
    const refusal = forkRefusalFromRuntime(upstream.status, await upstream.text().catch(() => ""));
    return refuse(refusal.status, refusal.error, refusal.code);
  }
  const forked = (await upstream.json().catch(() => ({}))) as { messages?: unknown };
  const messages = typeof forked.messages === "number" ? forked.messages : null;

  if (already.data) {
    return NextResponse.json(
      {
        ok: true,
        session: {
          id: already.data.id,
          title: already.data.title,
          agent_id: already.data.agent_id,
          agent_slug: access.agentSlug,
          last_message_at: already.data.last_message_at,
        },
        messages,
      },
      { headers: NO_STORE },
    );
  }

  const created = await admin
    .from("chat_sessions")
    .insert(
      forkSessionRow({
        id: newSessionId,
        tenantId: tenant.tenantId,
        agentId: access.agentId,
        userId: tenant.userId,
        title,
        now: new Date().toISOString(),
        source: source.data,
      }),
    )
    .select("id, title, agent_id, last_message_at")
    .single();
  if (created.error) {
    // Two of the same request at once: the other one's row is in, and the
    // stored conversation is the one it points at. That is this fork, made.
    const raced = await admin
      .from("chat_sessions")
      .select("id, title, agent_id, last_message_at")
      .eq("id", newSessionId)
      .eq("tenant_id", tenant.tenantId)
      .eq("user_id", tenant.userId)
      .eq("agent_id", access.agentId)
      .maybeSingle();
    if (raced.data) {
      return NextResponse.json(
        {
          ok: true,
          session: { ...raced.data, agent_slug: access.agentSlug },
          messages,
        },
        { headers: NO_STORE },
      );
    }
    // Otherwise nothing points at the stored conversation: don't leave it.
    await tenantRuntimeFetch(tenant.tenantId, "/admin/memory/threads/delete", {
      method: "POST",
      body: JSON.stringify({ threadIds: [newSessionId] }),
    }).catch(() => undefined);
    return refuse(500, created.error.message);
  }

  return NextResponse.json(
    {
      ok: true,
      session: {
        id: created.data.id,
        title: created.data.title,
        agent_id: created.data.agent_id,
        agent_slug: access.agentSlug,
        last_message_at: created.data.last_message_at,
      },
      messages,
    },
    { status: 201, headers: NO_STORE },
  );
}
