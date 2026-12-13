import "server-only";

import { loadCallerAgentGrants } from "@/lib/agents/run-access";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Per-agent connection authorization (docs/plans/per-agent-auth.md).
 *
 * Connecting or disconnecting an agent's OAuth credential is an EDIT of that
 * agent — the same scope rule the runtime agent-admin tools enforce via
 * `/api/runtime/agents/acting-scope`: owners/admins manage shared
 * agents; private connections remain with the agent owner. A workspace-public agent's connection
 * therefore becomes a declared service account only an owner/admin can bind.
 * Seeing a connection's status is a separate, wider rule (`canViewAgentConnections`).
 */

export type ConnectionAgent = {
  id: string;
  slug: string;
  owner_user_id: string | null;
  run_visibility: string | null;
  template_id: string | null;
  /** Set on clones — a clone never inherits its source's MCP credentials. */
  cloned_from_agent_id: string | null;
  /** The agent's model: a personal-plan model gates Google connects (ai-training-confirm.ts). */
  model?: string | null;
};

/** The agent row a connection operation targets, or null when the slug is unknown. */
export async function resolveConnectionAgent(
  tenantId: string,
  agentSlug: string,
): Promise<ConnectionAgent | null> {
  const { data, error } = await supabaseAdmin()
    .from("agents")
    .select("id, slug, owner_user_id, run_visibility, template_id, cloned_from_agent_id, model")
    .eq("tenant_id", tenantId)
    .eq("slug", agentSlug)
    .maybeSingle<ConnectionAgent>();
  if (error) throw new Error(`agent lookup failed: ${error.message}`);
  return data ?? null;
}

/** May `userId` (with tenant role `role`) manage this agent's connections? */
export function canManageAgentConnection(
  role: string | null | undefined,
  agent: Pick<ConnectionAgent, "owner_user_id" | "run_visibility">,
  userId: string,
): boolean {
  if (agent.owner_user_id === userId) return true;
  return agent.run_visibility !== "private" && (role === "owner" || role === "admin");
}

/**
 * May `userId` see this agent's connection STATUS — connected or not, and who
 * to ask? Wider than managing (`canManageAgentConnection`): a shared agent's
 * status is member-readable, and a private agent's reaches the people it is
 * shared with — its owner and its `agent_members` grantees (runner or editor),
 * who already run the agent on those accounts. Everyone else gets nothing:
 * the metadata can identify personal accounts, and tenant role opens no
 * private content.
 */
export function canViewAgentConnections(
  agent: Pick<ConnectionAgent, "id" | "owner_user_id" | "run_visibility">,
  userId: string,
  grantedAgentIds: ReadonlySet<string>,
): boolean {
  if (agent.run_visibility !== "private") return true;
  return agent.owner_user_id === userId || grantedAgentIds.has(agent.id);
}

/** Route form of `canViewAgentConnections`: loads the caller's grants only when they decide it. */
export async function callerCanViewAgentConnections(
  tenantId: string,
  agent: Pick<ConnectionAgent, "id" | "owner_user_id" | "run_visibility">,
  userId: string,
): Promise<boolean> {
  if (canViewAgentConnections(agent, userId, new Set())) return true;
  return canViewAgentConnections(agent, userId, await loadCallerAgentGrants(tenantId, userId));
}

/**
 * Website sign-ins (`browser-credential` lane, the Keychain) follow a
 * STRICTER rule than other connections: they are personal in a way an OAuth
 * grant is not — the metadata alone (username, site, when it changed) reveals
 * which accounts a member handed to their agent. So seeing and managing them
 * collapse to one predicate: the agent's owner alone. Agent computer
 * owner/admin is no exception — not for an agent without an owner, and not
 * for keys left by a deleted agent (`agent` null), which nobody may reach.
 * Nor do sign-ins pass to anyone else with the agent: deleting or re-owning
 * an agent purges them (`purgeAgentBrowserCredentials`).
 */
export function canAccessAgentSignIns(
  agent: Pick<ConnectionAgent, "owner_user_id"> | null,
  userId: string,
): boolean {
  return Boolean(agent?.owner_user_id) && agent?.owner_user_id === userId;
}
