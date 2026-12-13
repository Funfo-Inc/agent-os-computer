/**
 * What the `/create-agent` composer command resolves from the roster before
 * it composes its canned prompt — and whether to offer the command at all.
 *
 * The command asks the agent you are chatting with to bottle this
 * conversation's workflow into a NEW agent. Two facts about that are the
 * composer's to settle, not the model's:
 *
 *   - **Whether this agent can build agents.** `agent_create` is an admin
 *     tool: the workspace's admin agent and each member's Agent Manager carry
 *     it (`DEFAULT_LEADER_ADMIN_TOOLS`), ordinary workers don't. Offered to a
 *     worker, the command could only ever end in a hand-off ("ask your Agent
 *     Manager"), so the composer offers it ONLY to an agent whose roster row
 *     carries the tool — `canCreateAgents`. On every other agent the command
 *     is absent from the menu, and a hand-typed `/create-agent` sends as plain
 *     text like any unknown `/word`.
 *   - **What this agent is configured with.** The obvious move is to have it
 *     read its own `tool_names` / `skill_names` with `agent_get`, but nothing
 *     in a turn tells a model its own slug to pass it. The composer already
 *     holds the roster row, so the prompt ships the configuration as data —
 *     `describeSourceAgentConfig` — for the new agent to be built to match.
 *
 * Pure module (no React, no DOM) so the composer and the tests share it.
 */

/**
 * The admin tool that creates agents. Restated here rather than imported from
 * `src/lib/mastra/default-agents.ts` (whose `DEFAULT_LEADER_ADMIN_TOOLS` is
 * the seed's list): that module reaches `node:crypto` through the slug
 * minting and so cannot be imported into a client bundle. The test next to
 * this file imports both and checks the seed still hands this tool out.
 */
export const AGENT_CREATE_TOOL = "agent_create";

/** The roster field that decides whether the command is offered. */
export type CreateAgentCapableCandidate = {
  tool_names?: readonly string[] | null;
};

/**
 * Whether the agent this composer talks to can build agents itself. False for
 * a missing row or an absent `tool_names`: with no evidence of the tool the
 * command stays hidden rather than being offered to an agent that would only
 * have to decline.
 */
export function canCreateAgents(
  agent: CreateAgentCapableCandidate | null | undefined,
): boolean {
  return agent?.tool_names?.includes(AGENT_CREATE_TOOL) === true;
}

/** The roster fields the new agent has to be built to match. */
export type CreateAgentSourceConfig = {
  slug?: string | null;
  name?: string | null;
  model?: string | null;
  tool_names?: readonly string[] | null;
  mcp_client_ids?: readonly string[] | null;
  skill_names?: readonly string[] | null;
};

/** An empty list — the agent genuinely has none of these attached. */
const NONE = "(none)";
/** Absent from the roster row: not the same claim as "none attached". */
const UNKNOWN = "(unknown)";

function idList(values: readonly string[] | null | undefined): string {
  if (values == null) return UNKNOWN;
  const ids = values.map((value) => value.trim()).filter(Boolean);
  return ids.length > 0 ? ids.map((id) => `\`${id}\``).join(", ") : NONE;
}

/**
 * The current agent's configuration as the block the canned prompt carries —
 * field names verbatim (`tool_names`, `mcp_client_ids`, `skill_names`), ids in
 * backticks, so the agent calling `agent_create` can copy them across without
 * guessing. Language-neutral by construction: only the prose around it is
 * translated.
 */
export function describeSourceAgentConfig(
  agent: CreateAgentSourceConfig | null | undefined,
  fallbackSlug: string | null,
): string {
  const slug = agent?.slug?.trim() || fallbackSlug?.trim() || "";
  const name = agent?.name?.trim() ?? "";
  const identity = slug
    ? name && name !== slug
      ? `${name} (\`${slug}\`)`
      : `\`${slug}\``
    : name || UNKNOWN;
  const model = agent?.model?.trim();
  return [
    `- name: ${identity}`,
    `- model: ${model ? `\`${model}\`` : UNKNOWN}`,
    `- tool_names: ${idList(agent?.tool_names)}`,
    `- mcp_client_ids: ${idList(agent?.mcp_client_ids)}`,
    `- skill_names: ${idList(agent?.skill_names)}`,
  ].join("\n");
}
