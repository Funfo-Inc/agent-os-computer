import "server-only";

import { agentSafeDisplayNames } from "@/lib/api/user-display-name";
import {
  buildSharedKeyViews,
  chatAudienceFor,
  planSharedKeyChange,
  type ChatAudience,
  type SharedKeyAccessAgent,
  type SharedKeyAccessPayload,
  type SharedKeyId,
  type SharedKeyStoredPolicy,
} from "@/lib/connections/shared-key-catalog";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Keychain → Shared: who may use each shared key. The agent computer stores and
 * enforces the policy (`/admin/shared-key-access`); this module is where roles
 * are checked, because that route only knows the gateway secret.
 *
 *   owner / admin  switch a key between All agents and By approval, approve or
 *                  remove any agent.
 *   agent's owner  ask for access for their own agent, or cancel that request.
 */

const ROUTE = "/admin/shared-key-access";

type RuntimePolicyBody = { keys?: SharedKeyStoredPolicy };

function isManagerRole(role: string): boolean {
  return role === "owner" || role === "admin";
}

/** An agent computer from before this feature has no route: it can't enforce a rule. */
function isMissingRoute(err: unknown): boolean {
  return err instanceof RuntimeHttpError && err.status === 404;
}

async function secretNames(tenantId: string): Promise<Set<string>> {
  const body = await tenantRuntimeApi<{ secrets?: Array<{ key?: string }> }>(
    tenantId,
    "/admin/secrets/runtime",
  );
  const rows = Array.isArray(body?.secrets) ? body.secrets : [];
  return new Set(rows.map((row) => row.key).filter((key): key is string => typeof key === "string"));
}

/** Who can chat with each agent, by agent id, for "who can make it use this key". */
export async function loadChatAudiences(
  tenantId: string,
  agents: ReadonlyArray<{ id: string; run_visibility: string; owner_user_id: string | null }>,
): Promise<Map<string, ChatAudience>> {
  const { data, error } = await supabaseAdmin()
    .from("agent_members")
    .select("agent_id, user_id")
    .eq("tenant_id", tenantId);
  if (error) throw new Error(`agent grant lookup failed: ${error.message}`);
  const owners = new Map(agents.map((agent) => [agent.id, agent.owner_user_id]));
  const grantees = new Map<string, number>();
  for (const row of data ?? []) {
    if (row.user_id === owners.get(row.agent_id)) continue;
    grantees.set(row.agent_id, (grantees.get(row.agent_id) ?? 0) + 1);
  }
  return new Map(
    agents.map((agent) => [
      agent.id,
      chatAudienceFor(agent.run_visibility, grantees.get(agent.id) ?? 0),
    ]),
  );
}

/** Agents that run on this computer. API agents run elsewhere and don't read these keys. */
async function loadAccessAgents(tenantId: string): Promise<SharedKeyAccessAgent[]> {
  const { data, error } = await supabaseAdmin()
    .from("agents")
    .select("id, slug, name, owner_user_id, run_visibility, status, kind, tool_names")
    .eq("tenant_id", tenantId);
  if (error) throw new Error(`agent lookup failed: ${error.message}`);
  const live = (data ?? []).filter((row) => row.status !== "deleted" && row.kind !== "serverless");
  const [audiences, ownerNames] = await Promise.all([
    loadChatAudiences(tenantId, live),
    agentSafeDisplayNames(live.map((row) => row.owner_user_id)),
  ]);
  return live.map((row) => ({
    slug: row.slug,
    name: row.name,
    ownerUserId: row.owner_user_id,
    ownerName: row.owner_user_id ? (ownerNames.get(row.owner_user_id) ?? null) : null,
    chat: audiences.get(row.id) ?? { kind: "owner" },
    toolNames: row.tool_names ?? [],
  }));
}

export async function loadSharedKeyAccess(input: {
  tenantId: string;
  userId: string;
  role: string;
}): Promise<SharedKeyAccessPayload> {
  const canManage = isManagerRole(input.role);
  let policy: RuntimePolicyBody;
  try {
    policy = await tenantRuntimeApi<RuntimePolicyBody>(input.tenantId, ROUTE);
  } catch (err) {
    if (isMissingRoute(err)) return { supported: false, canManage };
    throw err;
  }
  const [agents, names] = await Promise.all([
    loadAccessAgents(input.tenantId),
    secretNames(input.tenantId),
  ]);
  return {
    supported: true,
    canManage,
    keys: buildSharedKeyViews({
      policy: policy.keys ?? {},
      agents,
      secretNames: names,
      viewerId: input.userId,
      canManage,
    }),
  };
}

export class SharedKeyAccessError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "SharedKeyAccessError";
  }
}

async function putChange(tenantId: string, change: Record<string, unknown>): Promise<void> {
  await tenantRuntimeApi<unknown>(tenantId, ROUTE, {
    method: "PUT",
    body: JSON.stringify(change),
    // A write must land: approving on a sleeping computer shouldn't be lost.
    passive: false,
  });
}

/** Apply a change from the Keychain, after checking this person may make it. */
export async function changeSharedKeyAccess(input: {
  tenantId: string;
  userId: string;
  role: string;
  body: Record<string, unknown>;
}): Promise<void> {
  const [agents, names, policy] = await Promise.all([
    loadAccessAgents(input.tenantId),
    secretNames(input.tenantId),
    // This wakes a sleeping computer: the write below has to land anyway.
    tenantRuntimeApi<RuntimePolicyBody>(input.tenantId, ROUTE, { passive: false }),
  ]);
  const plan = planSharedKeyChange({
    body: input.body,
    canManage: isManagerRole(input.role),
    userId: input.userId,
    agents,
    secretNames: names,
    policy: policy.keys ?? {},
  });
  if (plan.kind === "error") throw new SharedKeyAccessError(plan.message, plan.status);
  if (plan.kind === "put") await putChange(input.tenantId, plan.change);
}

/**
 * An agent was deleted or changed hands: its approvals don't carry over, and its
 * copies of staged keys go. Throws, like the sign-in purge beside it, so a caller
 * can stop rather than hand a key to someone it was never approved for. Wakes a
 * sleeping computer for the same reason. A computer from before this feature has
 * no approvals to remove.
 */
export async function forgetAgentSharedKeyAccess(input: {
  tenantId: string;
  agentSlug: string;
}): Promise<void> {
  try {
    await putChange(input.tenantId, { action: "forget-agent", agent: input.agentSlug });
  } catch (err) {
    if (!isMissingRoute(err)) throw err;
  }
}

/**
 * May this agent use the shared key? For the agent page's connection cards, so
 * they don't claim a key the agent would be refused. A computer from before this
 * feature doesn't enforce the rule, so there the answer is yes.
 */
export async function sharedKeyUsableByAgent(
  tenantId: string,
  key: SharedKeyId,
  agentSlug: string,
): Promise<boolean> {
  try {
    const policy = await tenantRuntimeApi<RuntimePolicyBody>(tenantId, ROUTE);
    const entry = policy.keys?.[key];
    if (!entry) return true;
    return entry.who === "all" || entry.access?.[agentSlug] === "approved";
  } catch (err) {
    if (isMissingRoute(err)) return true;
    throw err;
  }
}
