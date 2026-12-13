/**
 * Which `agent_mcp_servers` row (runtime lane) a given acting agent should use
 * for one (client, server) — the ONE resolution chain shared by the mint
 * (`mintMcpAccessToken`) and the per-agent status list
 * (`GET /api/agents/mcp-connections?agent=`), so what the UI shows as
 * connected is exactly what the runtime will authenticate with.
 *
 * Chain (docs/plans/per-agent-auth.md, MCP lane):
 *  1. The agent's OWN row (`agent_id` matches) — the per-agent model.
 *  2. Cloned agents stop here: a clone copies the source's `mcp_client_ids`
 *     blueprint, never its credentials, so without its own row it is
 *     unconnected — this is what keeps a clone from silently acting under the
 *     source's account.
 *  3. Legacy per-member row (`agent_id` NULL, `owner_user_id` matches the
 *     person behind the request) — that person's own pre-migration
 *     connection, which keeps working for them with no backfill.
 *
 * Nothing else. The chain used to end with the row the agent computer's
 * client config points at, whoever's it was, and with any legacy row on
 * display paths: so an agent with no connection of its own could act with the
 * account of whoever last set that server up, for anyone who could run it,
 * and in chat-channel turns, where nobody is named
 * (docs/security/connection-fallback.md). Another agent's per-agent row is
 * never a candidate either: those are that agent's private credentials.
 */

export type McpConnectionRowLite = {
  id: string;
  agent_id: string | null;
  owner_user_id: string | null;
};

export type McpConnectionScope = {
  /** The acting agent's row id (`agents.id`), when known. */
  agentId?: string | null;
  /** `agents.cloned_from_agent_id` set — no legacy fallback for clones. */
  agentIsClone?: boolean;
  /** The person behind the request: whose own legacy row may answer. */
  ownerUserId?: string | null;
};

export function pickMcpConnectionRow<T extends McpConnectionRowLite>(
  rows: readonly T[],
  scope: McpConnectionScope,
): T | null {
  if (scope.agentId) {
    const own = rows.find((r) => r.agent_id === scope.agentId);
    if (own) return own;
    if (scope.agentIsClone) return null;
  }
  if (!scope.ownerUserId) return null;
  return rows.find((r) => !r.agent_id && r.owner_user_id === scope.ownerUserId) ?? null;
}
