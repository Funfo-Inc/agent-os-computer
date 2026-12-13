import { NextResponse, type NextRequest } from "next/server";

import {
  DEFAULT_AGENT_GRANT_ROLE,
  canManageAgentAccessSync,
  canTransferAgentOwnershipSync,
  isAgentGrantRole,
  type AgentGrantRole,
} from "@/lib/agents/edit-access";
import {
  notifyAgentIntroduced,
  notifyAgentMembersGranted,
  notifyAgentSharedWithWorkspace,
} from "@/lib/agents/share-notifications";
import { currentTenant } from "@/lib/api/current-tenant";
import { scheduleAgentGroupSync } from "@/lib/api/group-membership";
import { onboardingAgentIsProtected } from "@/lib/feed/members";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = { params: Promise<{ agentId: string }> };

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type AgentAccessRow = {
  id: string;
  slug: string;
  name: string;
  owner_user_id: string | null;
  run_visibility: string | null;
  cloneable: boolean | null;
  chat_history_shared_at: string | null;
};

async function resolveAgent(
  tenantId: string,
  idOrSlug: string,
): Promise<AgentAccessRow | null> {
  let query = supabaseAdmin()
    .from("agents")
    .select("id, slug, name, owner_user_id, run_visibility, cloneable, chat_history_shared_at")
    .eq("tenant_id", tenantId);
  query = UUID_RE.test(idOrSlug) ? query.eq("id", idOrSlug) : query.eq("slug", idOrSlug);
  const { data } = await query.maybeSingle<AgentAccessRow>();
  return data ?? null;
}

/**
 * GET /api/agents/[agentId]/access
 * Read an agent's run-access config (any workspace member, since config is
 * workspace-visible): visibility, owner, and the explicit member grant list.
 *
 * Two capability flags ride along, because the Access tab hosts two different
 * powers: `can_manage` — may the caller change visibility / cloneable / the
 * grant list (`canManageAgentAccessSync`: owner, or an admin on a
 * workspace-shared agent) — and `can_reassign` — may the caller hand the agent
 * to another member (`canTransferAgentOwnershipSync`: current owner only).
 * Tenant admins may manage shared access but cannot take ownership.
 *
 * `chat_history_shared_at` is the "Share chat history" switch (null = off):
 * since when the owner can read other people's chats with this agent. It is
 * returned to everyone who can read this config on purpose — the switch is an
 * announced setting, never a quiet one — and only the owner may change it
 * (`can_reassign` is that same owner-only rule).
 */
export async function GET(_request: NextRequest, { params }: Params) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const { agentId } = await params;
  const agent = await resolveAgent(tenant.tenantId, agentId);
  if (!agent) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }
  const { data: members } = await supabaseAdmin()
    .from("agent_members")
    .select("user_id, role")
    .eq("agent_id", agent.id);
  const grants = (members ?? []).map((row) => ({
    user_id: row.user_id,
    role: isAgentGrantRole(row.role) ? row.role : DEFAULT_AGENT_GRANT_ROLE,
  }));
  const protectedAgent = await onboardingAgentIsProtected(supabaseAdmin(), tenant.tenantId, agent.slug);
  return NextResponse.json(
    {
      run_visibility: agent.run_visibility ?? "public",
      owner_user_id: agent.owner_user_id,
      cloneable: agent.cloneable ?? false,
      chat_history_shared_at: agent.chat_history_shared_at,
      // `member_user_ids` is every grantee (the run list, unchanged shape for
      // older clients); `member_grants` adds what each grant confers.
      member_user_ids: grants.map((grant) => grant.user_id),
      member_grants: grants,
      can_manage: !protectedAgent && canManageAgentAccessSync(agent, tenant.userId, tenant.role),
      can_reassign: !protectedAgent && canTransferAgentOwnershipSync(agent, tenant.userId),
      access_locked_reason: protectedAgent ? "This agent keeps your personal onboarding history private." : null,
    },
    { headers: NO_STORE },
  );
}

/**
 * PATCH /api/agents/[agentId]/access
 * Update run visibility, the "Share chat history" switch (`share_chat_history`,
 * owner only) and/or the explicit member grant list. Restricted to the
 * agent owner — or a workspace owner/admin while the agent is workspace-shared;
 * on another member's private agent an admin is refused like anyone else. The
 * grant list is replaced wholesale
 * (only ids that are workspace members are kept), passed either as
 * `member_grants` ([{ user_id, role }] — the current shape, which says what
 * each grant confers) or as `member_user_ids` (the pre-role shape: a bare id
 * list). In the legacy shape an id that is already granted KEEPS its current
 * role, so an older client saving the access tab can't silently demote an
 * editor back to a runner.
 */
export async function PATCH(request: NextRequest, { params }: Params) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const { agentId } = await params;
  const agent = await resolveAgent(tenant.tenantId, agentId);
  if (!agent) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }
  if (!canManageAgentAccessSync(agent, tenant.userId, tenant.role)) {
    return NextResponse.json(
      {
        error:
          (agent.run_visibility ?? "public") === "private"
            ? "Only this agent's owner can change who runs it."
            : "Only this agent's owner or an agent computer owner/admin can change who runs it.",
      },
      { status: 403, headers: NO_STORE },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    run_visibility?: unknown;
    member_user_ids?: unknown;
    member_grants?: unknown;
    cloneable?: unknown;
    share_chat_history?: unknown;
  } | null;
  if (!body) {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }
  // "Share chat history" lets the agent's owner read other people's chats, so
  // it is the owner's switch alone: an admin who may manage a shared agent's
  // access still can't flip it. Checked before anything is written, so a
  // refused request changes nothing.
  if (body.share_chat_history !== undefined) {
    if (typeof body.share_chat_history !== "boolean") {
      return NextResponse.json(
        { error: "share_chat_history must be a boolean" },
        { status: 400, headers: NO_STORE },
      );
    }
    if (!agent.owner_user_id || agent.owner_user_id !== tenant.userId) {
      return NextResponse.json(
        { error: "Only this agent's owner can turn Share chat history on or off." },
        { status: 403, headers: NO_STORE },
      );
    }
  }

  const admin = supabaseAdmin();
  if (await onboardingAgentIsProtected(admin, tenant.tenantId, agent.slug)) {
    const requestedGrants = body.member_grants !== undefined || body.member_user_ids !== undefined ? parseRequestedGrants(body) : null;
    if ((body.run_visibility !== undefined && body.run_visibility !== "private") || body.cloneable === true
      || body.share_chat_history === true
      || (requestedGrants && [...requestedGrants.keys()].some((id) => id !== agent.owner_user_id))) {
      return NextResponse.json({ error: "This agent keeps your personal onboarding history private and cannot be shared. Create another agent to collaborate." }, { status: 409, headers: NO_STORE });
    }
  }
  // Pre-update state, so notifications fire only on actual transitions —
  // re-saving an already-shared agent must not re-notify the workspace.
  const wasPublic = (agent.run_visibility ?? "public") === "public";
  const wasCloneable = agent.cloneable === true;
  const shareTarget = { id: agent.id, slug: agent.slug, name: agent.name };

  // Blueprint sharing: allow/deny workspace members cloning this agent while
  // it stays private (orthogonal to run_visibility — public agents are always
  // cloneable regardless of this flag).
  if (body.cloneable !== undefined) {
    if (typeof body.cloneable !== "boolean") {
      return NextResponse.json(
        { error: "cloneable must be a boolean" },
        { status: 400, headers: NO_STORE },
      );
    }
    const { error } = await admin
      .from("agents")
      .update({ cloneable: body.cloneable })
      .eq("tenant_id", tenant.tenantId)
      .eq("id", agent.id);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
    }
    // Turning blueprint sharing ON for a private agent is the "introduce"
    // moment. Public agents are cloneable by definition — no news there.
    if (body.cloneable && !wasCloneable && !wasPublic) {
      await notifyAgentIntroduced({
        admin,
        tenantId: tenant.tenantId,
        agent: shareTarget,
        actorUserId: tenant.userId,
      });
    }
  }

  // Share chat history. The database stamps the moment (with the clock that
  // stamps each chat's start) and keeps it when the switch is already on;
  // off clears it, and with it the owner's access to every chat it covered.
  // See the migration for why this is a function and not an update.
  let chatHistorySharedAt = agent.chat_history_shared_at;
  if (typeof body.share_chat_history === "boolean") {
    const { data, error } = await admin.rpc("set_agent_chat_history_sharing", {
      p_tenant: tenant.tenantId,
      p_agent: agent.id,
      p_owner: tenant.userId,
      p_on: body.share_chat_history,
    });
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 409, headers: NO_STORE });
    }
    chatHistorySharedAt = data ?? null;
  }

  if (body.run_visibility !== undefined) {
    if (body.run_visibility !== "public" && body.run_visibility !== "private") {
      return NextResponse.json(
        { error: "run_visibility must be 'public' or 'private'" },
        { status: 400, headers: NO_STORE },
      );
    }
    const patch: { run_visibility: string; owner_user_id?: string } = {
      run_visibility: body.run_visibility,
    };
    // Making an ownerless agent private would lock everyone out; stamp the
    // caller as owner so they retain access and can manage it.
    if (body.run_visibility === "private" && !agent.owner_user_id) {
      patch.owner_user_id = tenant.userId;
    }
    const { error } = await admin
      .from("agents")
      .update(patch)
      .eq("tenant_id", tenant.tenantId)
      .eq("id", agent.id);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
    }
    if (body.run_visibility === "public" && !wasPublic) {
      await notifyAgentSharedWithWorkspace({
        admin,
        tenantId: tenant.tenantId,
        agent: shareTarget,
        actorUserId: tenant.userId,
      });
    }
    scheduleAgentGroupSync(tenant.tenantId, [agent.slug]);
  }

  if (body.member_grants !== undefined || body.member_user_ids !== undefined) {
    const requestedRoles = parseRequestedGrants(body);
    if (requestedRoles === null) {
      return NextResponse.json(
        {
          error:
            "member_grants must be an array of { user_id, role } with role 'runner' or 'editor' (or pass member_user_ids as an array of user ids)",
        },
        { status: 400, headers: NO_STORE },
      );
    }
    const requested = [...requestedRoles.keys()];
    // Keep only ids that are actually members of this workspace.
    let validIds: string[] = [];
    if (requested.length > 0) {
      const { data: validMembers } = await admin
        .from("tenant_members")
        .select("user_id")
        .eq("tenant_id", tenant.tenantId)
        .in("user_id", requested);
      validIds = (validMembers ?? []).map((row) => row.user_id);
    }
    // Snapshot the old grant list before the replace, so only genuinely NEW
    // grantees get notified — re-saving the same list stays silent — and so
    // the legacy id-only shape can carry each existing role forward.
    const { data: previousGrants } = await admin
      .from("agent_members")
      .select("user_id, role")
      .eq("agent_id", agent.id);
    const previousIds = new Set((previousGrants ?? []).map((row) => row.user_id));
    const previousRoles = new Map(
      (previousGrants ?? []).map((row) => [
        row.user_id as string,
        isAgentGrantRole(row.role) ? row.role : DEFAULT_AGENT_GRANT_ROLE,
      ]),
    );
    const roleFor = (userId: string): AgentGrantRole =>
      requestedRoles.get(userId) ?? previousRoles.get(userId) ?? DEFAULT_AGENT_GRANT_ROLE;
    // One transaction: a failed insert must not silently revoke the old list.
    const { error: replaceError } = await admin.rpc("replace_agent_member_grants", {
      p_tenant: tenant.tenantId, p_agent: agent.id,
      p_grants: validIds.map((userId) => ({ user_id: userId, role: roleFor(userId) })),
    });
    if (replaceError) return NextResponse.json({ error: replaceError.message }, { status: 409, headers: NO_STORE });
    scheduleAgentGroupSync(tenant.tenantId, [agent.slug]);
    // Grants only gate access while the agent is private (this request may
    // have just changed visibility — use the effective value, not the
    // pre-update row). Public agents are open to everyone already.
    const effectivelyPublic =
      body.run_visibility !== undefined
        ? body.run_visibility === "public"
        : wasPublic;
    const newlyGranted = validIds.filter((id) => !previousIds.has(id));
    if (!effectivelyPublic && newlyGranted.length > 0) {
      await notifyAgentMembersGranted({
        admin,
        tenantId: tenant.tenantId,
        agent: shareTarget,
        actorUserId: tenant.userId,
        userIds: newlyGranted,
      });
    }
  }

  return NextResponse.json(
    { ok: true, chat_history_shared_at: chatHistorySharedAt },
    { headers: NO_STORE },
  );
}

/**
 * The requested grant list as user id → role, from either accepted shape.
 * Returns null when the body is malformed (the caller turns that into a 400)
 * and an empty map when the list is empty — "revoke everyone" is a legitimate
 * request, distinct from "don't touch the list", which is `undefined` and
 * handled before this is called.
 *
 * The legacy `member_user_ids` shape carries no role. It maps every id to
 * undefined rather than to 'runner' so the caller can fall back to the role
 * already stored, instead of demoting existing editors on every save from an
 * older client.
 */
function parseRequestedGrants(body: {
  member_grants?: unknown;
  member_user_ids?: unknown;
}): Map<string, AgentGrantRole | undefined> | null {
  const out = new Map<string, AgentGrantRole | undefined>();
  if (body.member_grants !== undefined) {
    if (!Array.isArray(body.member_grants)) return null;
    for (const entry of body.member_grants) {
      if (!entry || typeof entry !== "object") return null;
      const { user_id: userId, role } = entry as { user_id?: unknown; role?: unknown };
      if (typeof userId !== "string" || userId.length === 0) return null;
      if (role !== undefined && !isAgentGrantRole(role)) return null;
      out.set(userId, role ?? DEFAULT_AGENT_GRANT_ROLE);
    }
    return out;
  }
  if (!Array.isArray(body.member_user_ids)) return null;
  for (const userId of body.member_user_ids) {
    if (typeof userId === "string" && userId.length > 0) out.set(userId, undefined);
  }
  return out;
}
