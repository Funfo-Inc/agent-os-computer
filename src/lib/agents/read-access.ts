import "server-only";

import { canRunAgentSync, loadCallerAgentGrants, type TenantRole } from "./run-access";
import { supabaseAdmin } from "@/lib/supabase/server";

type AgentReadFields = {
  id?: string;
  owner_user_id?: string | null;
  run_visibility?: string | null;
  cloneable?: boolean | null;
};

/** Blueprint sharing is an explicit grant to read config, never credentials or files. */
export function canReadAgentConfig(
  agent: AgentReadFields,
  userId: string,
  grants: Set<string>,
  role: TenantRole,
): boolean {
  return agent.cloneable === true || canRunAgentSync(agent, userId, grants, role);
}

/**
 * Keep the roster entry (who it is, who owns it, what it runs on) without the
 * private configuration: prompts, tools, skills, MCP clients, profile card.
 */
const DIRECTORY_FIELDS = [
  "id", "slug", "name", "description", "model", "status", "kind", "created_at",
  "owner_user_id", "run_visibility", "cloneable", "chat_history_shared_at", "template_id", "template_version",
];

export function redactPrivateAgentConfig<T extends AgentReadFields>(agent: T): T {
  const record = agent as Record<string, unknown>;
  return {
    ...Object.fromEntries(DIRECTORY_FIELDS.filter((key) => key in record).map((key) => [key, record[key]])),
    // An omitted prompt means "detail still loading" to the existing UI.
    instructions: "",
  } as unknown as T;
}

export async function canReadAgentConfigBySlug(input: {
  tenantId: string; agentSlug: string; userId: string; role: TenantRole;
}): Promise<boolean> {
  const { data: agent, error } = await supabaseAdmin().from("agents")
    .select("id, owner_user_id, run_visibility, cloneable")
    .eq("tenant_id", input.tenantId).eq("slug", input.agentSlug).maybeSingle();
  if (error) throw new Error(error.message);
  if (!agent) return false;
  return canReadAgentConfig(agent, input.userId, await loadCallerAgentGrants(input.tenantId, input.userId), input.role);
}
