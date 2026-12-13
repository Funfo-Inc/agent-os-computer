import "server-only";

import {
  canChangeAgentModelSync,
  canEditAgentSync,
  canManageAgentSync,
  isUndeletableAgentSlug,
} from "@/lib/agents/edit-access";
import { canReadAgentConfig, redactPrivateAgentConfig } from "@/lib/agents/read-access";
import { canRunAgentSync, loadCallerAgentGrants } from "@/lib/agents/run-access";
import { loadCallerEditorGrants } from "@/lib/api/agent-edit-guard";
import type { SupabaseAgent } from "@/lib/api/runtime-agents";

export type CallerGrants = { run: Set<string>; edit: Set<string> };

export type CallerTenant = { userId: string; role: "owner" | "admin" | "member" };

/**
 * Two grant queries, not one: ANY grant confers run access, only an 'editor'
 * grant confers edit. Reusing one set for both is exactly how sharing an agent
 * used to hand over the right to rewrite it.
 */
export async function loadCallerGrants(tenantId: string, userId: string): Promise<CallerGrants> {
  const [run, edit] = await Promise.all([
    loadCallerAgentGrants(tenantId, userId),
    loadCallerEditorGrants(tenantId, userId),
  ]);
  return { run, edit };
}

/**
 * Keep management metadata in the roster, but redact private configuration
 * unless the caller has run access or the owner explicitly shared the blueprint.
 * `can_run` tells the UI which agents this user may chat with. `can_edit`/`can_delete`
 * mirror the server gates (edit-access.ts + the DELETE route) so the detail
 * page can render read-only instead of offering saves that would 403.
 *
 * Shared by the list and the single-agent read so a row never carries a
 * different verdict depending on which route it came from.
 */
export function decorateForCaller<T extends SupabaseAgent>(
  agents: T[],
  tenant: CallerTenant,
  grants: CallerGrants,
) {
  return agents.map((agent) => ({
    ...(canReadAgentConfig(agent, tenant.userId, grants.run, tenant.role) ? agent : redactPrivateAgentConfig(agent)),
    is_owner: Boolean(agent.owner_user_id && agent.owner_user_id === tenant.userId),
    can_run: canRunAgentSync(agent, tenant.userId, grants.run, tenant.role),
    can_edit: canEditAgentSync(agent, tenant.userId, grants.edit, tenant.role),
    // Wider than can_edit for owners/admins: the model is the one field they
    // may set on another member's private agent.
    can_change_model: canChangeAgentModelSync(agent, tenant.userId, grants.edit, tenant.role),
    // Owner-or-admin, minus the seeded agents the DELETE route refuses outright
    // — so the UI never offers a delete that would 403.
    can_delete:
      canManageAgentSync(agent, tenant.userId, tenant.role) &&
      !isUndeletableAgentSlug(agent.slug, agent.owner_user_id),
  }));
}
