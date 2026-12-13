/**
 * Which OAuth connection (if any) an agent needs before it can meaningfully
 * be used.
 *
 * The requirement is DERIVED FROM THE AGENT'S TOOLS, not declared on the agent
 * row — an agent that carries `gbp_*` tools needs a Google (GBP) connection no
 * matter how it was created: seeded from a specialist template, built by hand
 * in the UI, or spawned by the admin agent via `agent_create`. Deriving from
 * capability means creators (human or LLM) can't forget — or lie about — the
 * flag, and it self-heals when the tools are removed later.
 *
 * The specialist template's `lanes` declarations remain as a CATALOG-level
 * hint (shown before any agent exists) and as a fallback for template-seeded
 * agents whose row hasn't hydrated `tool_names` yet.
 *
 * Scope note (docs/plans/per-agent-auth.md): the credential belongs to the
 * AGENT — `tenant_llm_oauth_creds` rows keyed `(tenant_id, provider,
 * agent_id)`, with legacy per-member rows (keyed `owner_user_id`) read as a
 * fallback. Lark follows the per-agent model through a different mechanism
 * (each agent's `LARK_CONFIG_HOME` points at its own
 * `agents/<slug>/.config/lark` on the runtime volume) — it is a `device-qr`
 * lane, not an oauth-popup one. Card copy lives in the lane registry
 * (`oauthCard` on each oauth-popup lane).
 */
import {
  connectionLanesForAgent,
  connectionLanesForTools,
  isOauthPopupLane,
  type OauthPopupLaneId,
} from "@/lib/connections/lanes";

export type MemberOAuthProvider = OauthPopupLaneId;

/**
 * FIRST oauth-popup lane a raw tool list implies, or null. The tool-matching
 * rules live in the connection-lane registry
 * (`src/lib/connections/lanes.ts`); this helper survives for the single-card
 * surfaces (composer chip, left panel) — multi-lane surfaces iterate
 * `connectionLanesForTools`/`connectionLanesForAgent` instead.
 */
export function memberOAuthForTools(
  toolNames: readonly string[] | null | undefined,
): MemberOAuthProvider | null {
  const lane = connectionLanesForTools(toolNames).find(isOauthPopupLane);
  return lane?.id ?? null;
}

/**
 * FIRST provider a member must connect to use this agent, or null. Tools are
 * the primary signal; the specialist template's `lanes` are the fallback.
 */
export function agentRequiresMemberOAuth(
  agent:
    | { tool_names?: readonly string[] | null; template_id?: string | null }
    | null
    | undefined,
): MemberOAuthProvider | null {
  const lane = connectionLanesForAgent(agent).find(isOauthPopupLane);
  return lane?.id ?? null;
}
