import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 15;

const NO_STORE = { "Cache-Control": "no-store" } as const;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Known channel platforms; widen as new per-agent adapters land (Teams, web).
// "voice" rows are phone/browser call transcripts (voice/transcript-mirror.ts).
const PLATFORMS = new Set(["lark", "line", "slack", "teams", "voice", "imessage", "discord", "wechat", "email"]);

/**
 * POST /api/runtime/channel-threads
 *
 * Runtime → control-plane mirror for channel-originated conversations
 * (Lark DMs/@mentions today). The runtime calls this after handling an
 * inbound channel message so the conversation shows up in the web sidebar;
 * the transcript itself stays in runtime memory and hydrates through the
 * normal messages route by thread id.
 *
 * The mirror row is workspace-visible (`user_id` null — the human side of the
 * conversation is an external platform user, not an Agent OS account) and
 * read-only in the web UI.
 *
 * Auth: bearer + X-Mastra-Auth = the runtime gateway secret, same shape as
 * /api/runtime/email/send.
 *
 * Body: {
 *   tenantId: string,
 *   agentSlug: string,
 *   threadId: string,        // Mastra memory thread id (UUID)
 *   platform: "lark" | ...,
 *   resourceId: string,      // Mastra memory resource id: "lark:<open_id>" for a DM,
 *                            // "lark-group:<chat_id>" for a group (runtime group-memory.ts)
 *   title?: string,          // e.g. the platform author's display name
 * }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    agentSlug?: unknown;
    threadId?: unknown;
    platform?: unknown;
    resourceId?: unknown;
    title?: unknown;
  } | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid body" }, { status: 400, headers: NO_STORE });
  }

  const tenantId = stringValue(body.tenantId);
  const agentSlug = stringValue(body.agentSlug);
  const threadId = stringValue(body.threadId);
  const platform = stringValue(body.platform);
  const resourceId = stringValue(body.resourceId);
  const title = displayableTitle(stringValue(body.title));

  if (!tenantId) {
    return NextResponse.json({ error: "tenantId is required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (!agentSlug || !threadId || !platform || !resourceId) {
    return NextResponse.json(
      { error: "agentSlug, threadId, platform, resourceId are required" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!UUID_RE.test(threadId)) {
    return NextResponse.json({ error: "threadId must be a UUID" }, { status: 400, headers: NO_STORE });
  }
  if (!PLATFORMS.has(platform)) {
    return NextResponse.json({ error: `unknown platform ${platform}` }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  const { data: agent } = await admin
    .from("agents")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("slug", agentSlug)
    .maybeSingle();
  if (!agent) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }

  const now = new Date().toISOString();
  const { data: existing } = await admin
    .from("chat_sessions")
    .select("id, title, channel_platform, channel_resource_id, agent_id")
    .eq("id", threadId)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (existing) {
    // Guard: a web-chat session could theoretically collide on the UUID —
    // never convert one into a channel mirror.
    if (!existing.channel_platform) {
      return NextResponse.json({ error: "session exists and is not a channel thread" }, {
        status: 409,
        headers: NO_STORE,
      });
    }
    // Only fill a missing title — a member may have renamed the thread. A
    // stored raw platform id (early mirrors titled threads with the Lark
    // open id) counts as missing so it self-heals to a real name or null.
    const storedTitleUsable = displayableTitle(existing.title) !== null;
    // The runtime moved a group thread from its first sender's resource to
    // the group's own (runtime group-memory.ts). Transcripts are opened by
    // this resource, so it follows the runtime; only for the agent's own row.
    const resourceMoved = existing.channel_resource_id !== resourceId && existing.agent_id === agent.id;
    const { error } = await admin
      .from("chat_sessions")
      .update({
        last_message_at: now,
        ...(storedTitleUsable ? {} : { title }),
        ...(resourceMoved ? { channel_resource_id: resourceId } : {}),
      })
      .eq("id", threadId);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
    }
    return NextResponse.json({ ok: true, created: false }, { headers: NO_STORE });
  }

  const { error } = await admin.from("chat_sessions").insert({
    id: threadId,
    tenant_id: tenantId,
    agent_id: agent.id,
    user_id: null,
    title: title ?? null,
    channel_platform: platform,
    channel_resource_id: resourceId,
    last_message_at: now,
  });
  if (error) {
    // Unique-violation race with a concurrent mirror of the same thread: the
    // row exists now, so just bump it.
    if (error.code === "23505") {
      // Within this tenant only: a thread id that collides with another
      // tenant's session must not touch (or confirm) that row.
      await admin.from("chat_sessions").update({ last_message_at: now }).eq("id", threadId).eq("tenant_id", tenantId);
      return NextResponse.json({ ok: true, created: false }, { headers: NO_STORE });
    }
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true, created: true }, { headers: NO_STORE });
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/**
 * Titles must be human-readable. Raw platform ids (Lark open/union/chat ids
 * like `ou_…`) are worse than no title — the sidebar has a sensible
 * "<agent> thread" fallback for null.
 */
function displayableTitle(value: string | null): string | null {
  if (!value) return null;
  if (/^(ou|on|od|oc)_[a-z0-9]+$/i.test(value)) return null;
  return value;
}
