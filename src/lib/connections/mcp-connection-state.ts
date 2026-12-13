/**
 * Pure helpers for an agent's MCP connections — the runtime-lane
 * `agent_mcp_servers` rows the control plane resolves per agent
 * (`GET /api/agents/mcp-connections?agent=`). Client-safe and hook-free, so
 * the composer chips, the detail-page checklist and the tests share one
 * reading of "connected".
 *
 * MCP connections are deliberately NOT connection lanes (`./lanes.ts`). A lane
 * is derived from an agent's first-party tool names and connects through the
 * agent's own in-chat card (`request_connection`); an MCP connection is
 * declared by `mcp_client_ids`, its OAuth is owned by the control plane, and
 * its only connect action is the provider's consent page opened from the UI.
 */

export type McpTool = { name: string; description?: string };

/** One (client, server) connection as the per-agent status route returns it. */
export type McpConnection = {
  clientId: string;
  serverKey: string | null;
  name: string;
  /** `active` / `error` / `pending`; null when THIS agent has no row yet. */
  status: string | null;
  error: string | null;
  /**
   * The catalog's one-time setup caveat for this server, shown before the
   * sign-in (see `MCP_CATALOG[].note`). Null for servers that just work.
   */
  note?: string | null;
  toolCount: number | null;
  tools?: McpTool[];
  /** Stamped by the per-agent view: can the VIEWER sign this agent in / out? */
  canManage?: boolean;
  /** Stamped by the per-agent view: a private agent, managed by its owner alone. */
  ownerOnly?: boolean;
};

export type McpConnectionState = "done" | "pending" | "error";

/**
 * Same reading as the lanes' `laneState`, minus "unknown": a listed MCP row
 * always carries a status, and "not loaded yet" is the query's job to say.
 */
export function mcpConnectionState(status: string | null | undefined): McpConnectionState {
  if (status === "active") return "done";
  if (status === "error") return "error";
  return "pending";
}

/**
 * The connections an agent actually carries, in the status route's order:
 * `mcp_client_ids` names the servers, while the route lists every server in
 * the workspace. A listed id with no row at all (the server was removed)
 * yields nothing — there is no row to sign into, so no chip and no
 * checklist row.
 */
export function attachedMcpConnections<T extends Pick<McpConnection, "clientId">>(
  connections: readonly T[] | null | undefined,
  mcpClientIds: readonly string[] | null | undefined,
): T[] {
  const attached = new Set(mcpClientIds ?? []);
  if (attached.size === 0) return [];
  return (connections ?? []).filter((conn) => attached.has(conn.clientId));
}
