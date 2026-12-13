import "server-only";

import { canRunAgentSync, loadCallerAgentGrants, type TenantRole } from "@/lib/agents/run-access";
import {
  forbiddenSubagentSlugs,
  runnableSubagentSlugs as keepRunnableSubagentSlugs,
  type SubagentRunAccess,
} from "@/lib/agents/subagent-access";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Route guards for `subagent_slugs`. Delegation is a run, so a slug the user
 * may not run may not be newly attached (PATCH) or carried into a copy
 * (clone) — see `src/lib/agents/subagent-access.ts` for the rule and why
 * already-saved picks are grandfathered.
 *
 * Run access is resolved from the Supabase mirror, which `mirrorRuntimeAgents`
 * refreshes on every agents listing (so the editor that just rendered the tab
 * wrote it) — but only for published agents. On the rare stale read the PATCH
 * guard fails closed: the save is refused naming the slug, and unchecking it in
 * the tab clears the refusal.
 */

type AgentRow = {
  id: string;
  slug: string;
  run_visibility: string | null;
  owner_user_id: string | null;
  subagent_slugs: string[] | null;
};

/** One pass over the tenant's agents: what `userId` may run, and what exists. */
async function loadRunAccess(
  tenantId: string,
  userId: string,
  callerRole: TenantRole | null | undefined,
  requested: readonly string[],
): Promise<SubagentRunAccess & { rows: AgentRow[] }> {
  const { data } = await supabaseAdmin()
    .from("agents")
    .select("id, slug, run_visibility, owner_user_id, subagent_slugs")
    .eq("tenant_id", tenantId);
  const rows = ((data ?? []) as AgentRow[]).filter((row) => Boolean(row.slug));

  const grantedAgentIds = await loadCallerAgentGrants(tenantId, userId);
  const runnable = new Set<string>();
  const known = new Set<string>();
  for (const row of rows) {
    known.add(row.slug);
    if (canRunAgentSync(row, userId, grantedAgentIds, callerRole)) runnable.add(row.slug);
  }

  return {
    rows,
    runnable,
    unknown: new Set(requested.filter((slug) => !known.has(slug))),
  };
}

/**
 * Slugs that must not be attached by this caller — empty means allowed. Used by
 * `PATCH /api/agents/[agentId]`, which refuses the save and names them.
 */
export async function forbiddenSubagentSlugsForCaller(params: {
  tenantId: string;
  agentSlug: string;
  userId: string;
  callerRole: TenantRole;
  requested: readonly string[];
}): Promise<string[]> {
  if (params.requested.length === 0) return [];
  const { rows, runnable, unknown } = await loadRunAccess(
    params.tenantId,
    params.userId,
    params.callerRole,
    params.requested,
  );
  return forbiddenSubagentSlugs({
    requested: params.requested,
    current: rows.find((row) => row.slug === params.agentSlug)?.subagent_slugs ?? [],
    runnable,
    unknown,
  });
}

/**
 * The subset of a copied roster the cloning member may keep. Used by
 * `cloneAgent`, which drops the rest rather than failing the clone — the same
 * shape as `resolvableSkillNames` beside it, and the same reasoning: a
 * reference that can't carry over is inert, not a reason to refuse the copy.
 */
export async function runnableSubagentSlugs(params: {
  tenantId: string;
  userId: string;
  callerRole?: TenantRole | null;
  slugs: readonly string[];
}): Promise<string[]> {
  if (params.slugs.length === 0) return [];
  const { runnable, unknown } = await loadRunAccess(
    params.tenantId,
    params.userId,
    params.callerRole,
    params.slugs,
  );
  return keepRunnableSubagentSlugs({ requested: params.slugs, runnable, unknown });
}
