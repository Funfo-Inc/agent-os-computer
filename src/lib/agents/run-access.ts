import "server-only";

import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Per-user *run* access control for agents.
 *
 * Config visibility is workspace-wide (every member can read every agent row,
 * so the clone gallery works). Run access is the separate axis enforced here:
 *
 *   - run_visibility = 'public'  → any workspace member may run.
 *   - run_visibility = 'private' → only owner_user_id, or a member listed in
 *                                  `agent_members`, may run.
 *   - run_visibility = 'admins'  → owner_user_id, an `agent_members` grantee, OR
 *                                  any member with tenant role owner/admin. Used
 *                                  by the workspace 管理者, whose admin tools must
 *                                  not be reachable by ordinary members.
 *
 * Callers have already passed `currentTenant()` (workspace membership), so the
 * only remaining question is whether THIS user may run THIS agent. Where the
 * caller's tenant role is already known, pass it as `callerRole` to avoid a
 * lookup; otherwise the async helpers resolve it from `tenant_members`.
 */

export type TenantRole = "owner" | "admin" | "member";

export type AgentRunAccessFields = {
  run_visibility?: string | null;
  owner_user_id?: string | null;
};

function isAdminRole(role: TenantRole | string | null | undefined): boolean {
  return role === "owner" || role === "admin";
}

async function resolveTenantRole(
  tenantId: string,
  userId: string,
): Promise<TenantRole | null> {
  const { data } = await supabaseAdmin()
    .from("tenant_members")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .maybeSingle();
  return (data?.role as TenantRole | undefined) ?? null;
}

/**
 * Synchronous check when the caller already knows the agent's run fields and
 * (optionally) the set of agent ids the user has an explicit grant on. Used by
 * the agents listing, which loads all of a user's grants once. Pass `callerRole`
 * so the 'admins' tier can be resolved without a query.
 */
export function canRunAgentSync(
  agent: AgentRunAccessFields & { id?: string },
  userId: string,
  grantedAgentIds?: Set<string>,
  callerRole?: TenantRole | null,
): boolean {
  const visibility = agent.run_visibility ?? "public";
  if (visibility === "public") return true;
  if (agent.owner_user_id && agent.owner_user_id === userId) return true;
  if (agent.id && grantedAgentIds?.has(agent.id)) return true;
  if (visibility === "admins" && isAdminRole(callerRole)) return true;
  return false;
}

/**
 * Authoritative single-agent check (one indexed lookup for the grant row when
 * the agent is restricted and the caller isn't the owner). Used on the run path
 * (chat / invoke) where we resolve exactly one agent. For the 'admins' tier,
 * pass `callerRole` if known; otherwise pass `tenantId` so the role can be
 * resolved.
 */
export async function canRunAgent(params: {
  agentId: string;
  runVisibility?: string | null;
  ownerUserId?: string | null;
  userId: string;
  tenantId?: string;
  callerRole?: TenantRole | null;
}): Promise<boolean> {
  const visibility = params.runVisibility ?? "public";
  if (visibility === "public") return true;
  if (params.ownerUserId && params.ownerUserId === params.userId) return true;

  const { data } = await supabaseAdmin()
    .from("agent_members")
    .select("user_id")
    .eq("agent_id", params.agentId)
    .eq("user_id", params.userId)
    .maybeSingle();
  if (data) return true;

  if (visibility === "admins") {
    const role =
      params.callerRole ??
      (params.tenantId
        ? await resolveTenantRole(params.tenantId, params.userId)
        : null);
    if (isAdminRole(role)) return true;
  }
  return false;
}

/**
 * Authoritative check when the caller only has an agent id (e.g. a task
 * assignee). Loads the agent's run fields, then applies the same logic. Returns
 * false for an unknown agent (deny by default). `tenantId` is reused to resolve
 * the role for the 'admins' tier when `callerRole` isn't passed.
 */
export async function canRunAgentById(
  tenantId: string,
  agentId: string,
  userId: string,
  callerRole?: TenantRole | null,
): Promise<boolean> {
  const { data } = await supabaseAdmin()
    .from("agents")
    .select("run_visibility, owner_user_id")
    .eq("tenant_id", tenantId)
    .eq("id", agentId)
    .maybeSingle();
  if (!data) return false;
  return canRunAgent({
    agentId,
    runVisibility: data.run_visibility,
    ownerUserId: data.owner_user_id,
    userId,
    tenantId,
    callerRole,
  });
}

/**
 * Load the set of agent ids in a tenant that `userId` has an explicit run grant
 * on, so a listing can compute `can_run` for every private agent in one query.
 */
export async function loadCallerAgentGrants(
  tenantId: string,
  userId: string,
): Promise<Set<string>> {
  const { data } = await supabaseAdmin()
    .from("agent_members")
    .select("agent_id")
    .eq("tenant_id", tenantId)
    .eq("user_id", userId);
  return new Set((data ?? []).map((row) => row.agent_id));
}

/** Apply the run gate to an already-loaded roster without per-agent queries. */
export async function filterRunnableAgents<T extends AgentRunAccessFields & { id: string }>(
  agents: readonly T[],
  tenantId: string,
  userId: string,
  callerRole?: TenantRole | null,
): Promise<T[]> {
  const needsGrant = agents.some((agent) => !canRunAgentSync(agent, userId, undefined, callerRole));
  const needsRole = callerRole === undefined && agents.some(
    (agent) => agent.run_visibility === "admins" && agent.owner_user_id !== userId,
  );
  const [grants, role] = await Promise.all([
    needsGrant ? loadCallerAgentGrants(tenantId, userId).catch(() => new Set<string>()) : undefined,
    needsRole ? resolveTenantRole(tenantId, userId).catch(() => null) : callerRole,
  ]);
  return agents.filter((agent) => canRunAgentSync(agent, userId, grants, role));
}

/** `canRunAgentById` for a caller that holds the agent's slug. */
export async function canRunAgentBySlug(
  tenantId: string,
  agentSlug: string,
  userId: string,
  callerRole?: TenantRole | null,
): Promise<boolean> {
  const { data } = await supabaseAdmin()
    .from("agents")
    .select("id, run_visibility, owner_user_id")
    .eq("tenant_id", tenantId)
    .eq("slug", agentSlug)
    .maybeSingle();
  if (!data) return false;
  return canRunAgent({
    agentId: data.id,
    runVisibility: data.run_visibility,
    ownerUserId: data.owner_user_id,
    userId,
    tenantId,
    callerRole,
  });
}
