import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import {
  AGENT_CHAT_LIST_MAX,
  listAgentChats,
  parseInstant,
  type AgentChatHistoryAgent,
  type AgentChatKind,
} from "@/lib/chat/agent-chat-history";
import { chatRunNotes } from "@/lib/chat/agent-chat-run-notes";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 15;

const NO_STORE = { "Cache-Control": "no-store" } as const;

const DEFAULT_LIMIT = 50;
const ALL_KINDS: readonly AgentChatKind[] = ["own", "member", "channel"];

/**
 * POST /api/runtime/agents/chat-history
 *
 * Runtime-only callback behind the `agent_chat_list` tool: the chats with one
 * agent that the acting person may read, optionally within a time window —
 * what "summarize the chats with this agent on <date>" needs before it can
 * read anything. The tool then reads them with `agent_thread_fetch`, where
 * `/api/runtime/thread-access` decides again per thread.
 *
 * What comes back is `listAgentChats` (src/lib/chat/agent-chat-history.ts),
 * the same list the agent page shows: the person's own chats with the agent,
 * the agent's channel conversations when they may run it, and — only for the
 * agent's owner, only while its "Share chat history" switch is on, only chats
 * started after it went on — other people's chats.
 *
 * Each chat also says whether it is a task's run and which replies in the
 * window failed (`chatRunNotes`), from the run records of the chats already
 * listed.
 *
 * SECURITY: everything is derived here from (tenantId, actingUserId, slug).
 * The model chooses the agent and the window, never whose chats it sees. In a
 * task's run the acting person is whoever the run is for: the task's creator,
 * or the person who pressed Run (`run-due-agent-tickets.ts`).
 *
 * Auth: per-tenant gateway secret; the acting user must be a member.
 * Body: { tenantId, actingUserId, slug, from?, to?, kinds?, limit? }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    actingUserId?: unknown;
    slug?: unknown;
    from?: unknown;
    to?: unknown;
    kinds?: unknown;
    limit?: unknown;
  } | null;

  const tenantId = stringValue(body?.tenantId);
  const actingUserId = stringValue(body?.actingUserId);
  const slug = stringValue(body?.slug);

  if (!tenantId) {
    return NextResponse.json({ error: "tenantId is required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (!actingUserId || !slug) {
    return NextResponse.json(
      { error: "actingUserId and slug are required" },
      { status: 400, headers: NO_STORE },
    );
  }

  const from = body?.from == null ? null : parseInstant(body.from);
  const to = body?.to == null ? null : parseInstant(body.to);
  if ((body?.from != null && !from) || (body?.to != null && !to)) {
    return NextResponse.json(
      { error: "from and to must be ISO 8601 date-times, e.g. 2026-11-11T00:00:00+09:00" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (from && to && from > to) {
    return NextResponse.json({ error: "from must not be after to" }, { status: 400, headers: NO_STORE });
  }
  const kinds = parseKinds(body?.kinds);
  if (!kinds) {
    return NextResponse.json(
      { error: "kinds must be an array of 'own', 'member' and/or 'channel'" },
      { status: 400, headers: NO_STORE },
    );
  }
  const limit =
    typeof body?.limit === "number" && Number.isFinite(body.limit)
      ? Math.max(1, Math.min(AGENT_CHAT_LIST_MAX, Math.floor(body.limit)))
      : DEFAULT_LIMIT;

  const admin = supabaseAdmin();

  // Membership is the floor: the gateway secret proves *a* runtime is calling,
  // not that the user it names belongs to the workspace it names.
  const { data: membership, error: membershipError } = await admin
    .from("tenant_members")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("user_id", actingUserId)
    .maybeSingle();
  if (membershipError) {
    return NextResponse.json({ error: membershipError.message }, { status: 500, headers: NO_STORE });
  }
  if (!membership) {
    return NextResponse.json(
      { error: "actingUserId is not a member of this agent computer" },
      { status: 403, headers: NO_STORE },
    );
  }
  const role = membership.role === "owner" || membership.role === "admin" ? membership.role : "member";

  const { data: agent, error: agentError } = await admin
    .from("agents")
    .select("id, name, owner_user_id, run_visibility, chat_history_shared_at")
    .eq("tenant_id", tenantId)
    .eq("slug", slug)
    .maybeSingle<AgentChatHistoryAgent & { name: string | null }>();
  if (agentError) {
    return NextResponse.json({ error: agentError.message }, { status: 500, headers: NO_STORE });
  }
  if (!agent) {
    return NextResponse.json(
      { error: `no control-plane record for agent '${slug}'` },
      { status: 404, headers: NO_STORE },
    );
  }

  try {
    const { chats, hasMore } = await listAgentChats(admin, {
      tenantId,
      userId: actingUserId,
      tenantRole: role,
      agent,
      kinds,
      from,
      to,
      limit,
    });
    const isOwner = Boolean(agent.owner_user_id) && agent.owner_user_id === actingUserId;
    const runNotes = await chatRunNotes(admin, {
      tenantId,
      sessionIds: chats.map((chat) => chat.id),
      from,
      to,
    });
    return NextResponse.json(
      {
        ok: true,
        agentSlug: slug,
        agentName: agent.name,
        // Why other people's chats are or aren't in the list, so the agent can
        // say so instead of reporting "nobody chatted".
        memberChats: !isOwner
          ? "not_owner"
          : agent.chat_history_shared_at
            ? "shared"
            : "switch_off",
        sharedSince: isOwner ? agent.chat_history_shared_at : null,
        chats: chats.map((chat) => ({
          threadId: chat.id,
          kind: chat.kind,
          title: chat.title,
          person: chat.userName,
          channelPlatform: chat.channelPlatform,
          createdAt: chat.createdAt,
          lastMessageAt: chat.lastMessageAt,
          task: runNotes.get(chat.id)?.task ?? null,
          failedRuns: runNotes.get(chat.id)?.failedRuns ?? [],
        })),
        hasMore,
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500, headers: NO_STORE },
    );
  }
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/** Absent → every kind. Anything that isn't a list of known kinds → null (a 400). */
function parseKinds(value: unknown): readonly AgentChatKind[] | null {
  if (value == null) return ALL_KINDS;
  if (!Array.isArray(value) || value.length === 0) return null;
  const out = new Set<AgentChatKind>();
  for (const entry of value) {
    if (entry !== "own" && entry !== "member" && entry !== "channel") return null;
    out.add(entry);
  }
  return [...out];
}
