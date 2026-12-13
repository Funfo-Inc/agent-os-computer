import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { getSessionAccess } from "@/lib/chat/session-access";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { TaskTenantRole } from "@/lib/tasks/access";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 15;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/runtime/thread-access
 *
 * Runtime-only callback behind the `agent_thread_fetch` tool: resolve which
 * Mastra memory `resourceId` a thread lives under, for a given caller.
 *
 * The tool used to answer that itself, by pinning `resourceId` to the calling
 * user's id. That is right for a web-chat thread — the runtime scopes web chat
 * memory per user — but it is the wrong key for every thread that has no Agent OS
 * owner:
 *
 *   - a **channel mirror** (LINE/Lark/Slack/Teams/voice) stores its transcript
 *     under `chat_sessions.channel_resource_id`, e.g. `line:<user_id>`; and
 *   - a **surface session** (a background run started by an @mention in a feed
 *     group, project topic, artifact or ticket) stores its transcript under
 *     that surface's resource.
 *
 * Pinning to the caller made both unreadable: the Mastra memory route answers
 * `403 "thread belongs to a different resource"` on the mismatch, so an agent
 * asked to read a LINE thread its own workspace shows in the web UI reported
 * that it had no access to it.
 *
 * The web UI has always read those threads — `getSessionAccess` carries the
 * rule (a channel mirror asks the agent's run access; a surface session asks
 * the surface's audience; an owned thread asks owner-or-share, or the agent's
 * owner under its "Share chat history" switch). This route is that
 * same function, and deliberately not a second copy of the policy: the answer
 * an agent gets on your behalf must not be able to drift from the answer you
 * get in the browser.
 *
 * SECURITY: the resource id is *derived* here from (threadId, tenantId,
 * actingUserId) — never supplied by the model. That is what makes returning a
 * non-caller resource safe: the Mastra memory route trusts whatever
 * `resourceId` it is handed (this runtime configures no FGA provider), so the
 * decision has to be made before the value reaches it. A caller outside the
 * thread's audience gets the same 403/404 split the chat routes return, and
 * nothing about the thread comes back with it.
 *
 * Auth: per-tenant gateway secret; the acting user must be a member.
 * Body: { tenantId, actingUserId, threadId }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    actingUserId?: unknown;
    threadId?: unknown;
  } | null;
  const tenantId = stringValue(body?.tenantId);
  const actingUserId = stringValue(body?.actingUserId);
  const threadId = stringValue(body?.threadId);

  if (!tenantId) {
    return NextResponse.json({ error: "tenantId is required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (!actingUserId || !threadId) {
    return NextResponse.json(
      { error: "actingUserId and threadId are required" },
      { status: 400, headers: NO_STORE },
    );
  }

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

  const access = await getSessionAccess(admin, {
    sessionId: threadId,
    tenantId,
    userId: actingUserId,
    tenantRole: tenantRole(membership.role),
    // A read: the agent's owner may fetch a chat its "Share chat history"
    // switch covers, exactly as they can read it on the agent's page.
    allowOwnerHistory: true,
  });
  if (!access.ok) {
    return NextResponse.json(
      { error: access.error },
      { status: access.status, headers: NO_STORE },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      resourceId: access.access.memoryResourceId,
      agentSlug: access.access.agentSlug,
      channelPlatform: access.access.channelPlatform,
      runSurface: access.access.runSurface,
      role: access.access.role,
      title: access.access.title,
    },
    { headers: NO_STORE },
  );
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/** `tenant_members.role` → the role shape `getSessionAccess` widens on. */
function tenantRole(role: unknown): TaskTenantRole {
  return role === "owner" || role === "admin" ? role : "member";
}
