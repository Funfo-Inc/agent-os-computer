import { CONNECTION_LANES } from "@/lib/connections/lanes";

/**
 * What each agent is plugged into, for the HQ org chart: the chat channels
 * people reach it on (Lark, LINE, Slack…) and the accounts it is signed in to
 * (Google, GitHub, freee, an MCP server…). One read for the whole agent
 * computer, from the database alone, so the chart never wakes a sleeping
 * computer to draw a logo.
 *
 * Only what the database knows is here. Sign-ins the agent computer keeps for
 * itself (a personal Lark sign-in, X / Meta / AWS-style keys) are not, and
 * neither are legacy per-member rows: their answer depends on who runs the
 * agent. The agent's own Connections tab stays the full, live answer.
 *
 * Client-safe: the route builds the payload with it and the chart reads its
 * types.
 */

/** `ok` = working; `attention` = connected once, now failing (reconnect). */
export type AgentLinkState = "ok" | "attention";

export type AgentChannelLink = { platform: string; state: AgentLinkState };

export type AgentConnectionLink =
  /** A connection lane (`src/lib/connections/lanes.ts`) by its id. */
  | { kind: "lane"; id: string; state: AgentLinkState }
  /** An MCP server the agent carries, by its client id. */
  | { kind: "mcp"; id: string; name: string; state: AgentLinkState };

export type AgentLinks = {
  channels: AgentChannelLink[];
  connections: AgentConnectionLink[];
};

export type AgentLinkAgentRow = {
  id: string;
  slug: string;
  owner_user_id: string | null;
  run_visibility: string | null;
  mcp_client_ids: string[] | null;
  status?: string | null;
};

export type AgentLinkChannelRow = { agent_slug: string; platform: string; status: string | null };
export type AgentLinkOauthRow = { agent_id: string | null; provider: string; status: string | null };
export type AgentLinkMcpRow = {
  agent_id: string | null;
  runtime_mcp_client_id: string | null;
  name: string | null;
  oauth_status: string | null;
};

/** Channels in the order people know them; anything newer sorts after, by name. */
const CHANNEL_ORDER = ["lark", "slack", "line", "teams", "discord", "wechat", "imessage", "email", "voice"];
const LANE_ORDER = new Map(CONNECTION_LANES.map((lane, index) => [lane.id as string, index]));

function channelState(status: string | null): AgentLinkState | null {
  // `pending` is a setup that never finished (or a mirror the channel tab has
  // not reconciled yet): nothing to show until it is real.
  if (status === "active") return "ok";
  if (status === "error") return "attention";
  return null;
}

function connectionState(status: string | null): AgentLinkState | null {
  if (status === "active") return "ok";
  if (status === "error") return "attention";
  return null;
}

/**
 * Build the per-agent links the caller may see, keyed by agent slug. Agents
 * with nothing to show are left out.
 *
 * Who sees what follows the rules of the agent's own page:
 * - connections, like `canViewAgentConnections`: a shared agent's for every
 *   member; a private agent's for its owner and the people it is shared with;
 * - channels, like `canReadAgentChannelsBySlug`: a shared agent's for every
 *   member; a private agent's for its owner and its editors.
 * Tenant role opens nothing private.
 */
export function buildAgentLinks(input: {
  userId: string;
  agents: readonly AgentLinkAgentRow[];
  /** The caller's `agent_members` rows: agent id → role. */
  grants: ReadonlyMap<string, string>;
  channels: readonly AgentLinkChannelRow[];
  oauth: readonly AgentLinkOauthRow[];
  mcp: readonly AgentLinkMcpRow[];
}): Record<string, AgentLinks> {
  const live = input.agents.filter((agent) => agent.status !== "deleted");
  const isPrivate = (agent: AgentLinkAgentRow) => agent.run_visibility === "private";
  const owns = (agent: AgentLinkAgentRow) => agent.owner_user_id === input.userId;
  const canSeeConnections = (agent: AgentLinkAgentRow) =>
    !isPrivate(agent) || owns(agent) || input.grants.has(agent.id);
  const canSeeChannels = (agent: AgentLinkAgentRow) =>
    !isPrivate(agent) || owns(agent) || input.grants.get(agent.id) === "editor";

  const bySlug = new Map(live.map((agent) => [agent.slug, agent]));
  const byId = new Map(live.map((agent) => [agent.id, agent]));
  const out: Record<string, AgentLinks> = {};
  const entry = (slug: string) => (out[slug] ??= { channels: [], connections: [] });

  for (const row of input.channels) {
    const agent = bySlug.get(row.agent_slug);
    const state = channelState(row.status);
    if (!agent || !state || !canSeeChannels(agent)) continue;
    const links = entry(agent.slug);
    // One row per (agent, platform) today; keep the worse state if that changes.
    const same = links.channels.find((c) => c.platform === row.platform);
    if (same) {
      if (state === "attention") same.state = state;
    } else {
      links.channels.push({ platform: row.platform, state });
    }
  }

  for (const row of input.oauth) {
    const agent = row.agent_id ? byId.get(row.agent_id) : undefined;
    const state = connectionState(row.status);
    // Rows that are not a lane (the ChatGPT plan, an own Google app's client)
    // are not something the agent is signed in to.
    if (!agent || !state || !LANE_ORDER.has(row.provider) || !canSeeConnections(agent)) continue;
    const links = entry(agent.slug);
    if (!links.connections.some((c) => c.kind === "lane" && c.id === row.provider)) {
      links.connections.push({ kind: "lane", id: row.provider, state });
    }
  }

  for (const row of input.mcp) {
    const agent = row.agent_id ? byId.get(row.agent_id) : undefined;
    const clientId = row.runtime_mcp_client_id;
    const state = connectionState(row.oauth_status);
    if (!agent || !clientId || !state || !canSeeConnections(agent)) continue;
    // A server the agent no longer carries is not one it uses.
    if (!(agent.mcp_client_ids ?? []).includes(clientId)) continue;
    const links = entry(agent.slug);
    const same = links.connections.find((c) => c.kind === "mcp" && c.id === clientId);
    if (same) {
      if (state === "attention") same.state = state;
    } else {
      links.connections.push({ kind: "mcp", id: clientId, name: row.name?.trim() || clientId, state });
    }
  }

  const channelRank = (platform: string) => {
    const index = CHANNEL_ORDER.indexOf(platform);
    return index < 0 ? CHANNEL_ORDER.length : index;
  };
  for (const links of Object.values(out)) {
    links.channels.sort(
      (a, b) => channelRank(a.platform) - channelRank(b.platform) || a.platform.localeCompare(b.platform),
    );
    // Lanes in registry order, then MCP servers by name.
    links.connections.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "lane" ? -1 : 1;
      if (a.kind === "lane" && b.kind === "lane") return LANE_ORDER.get(a.id)! - LANE_ORDER.get(b.id)!;
      return (a as { name: string }).name.localeCompare((b as { name: string }).name);
    });
  }
  return out;
}
