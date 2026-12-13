/**
 * In-process registry of the currently-built agent instances, keyed by slug.
 *
 * Exists so a tool executing INSIDE one agent's turn can invoke a sibling
 * agent directly — same process, no HTTP hop, no background-run slot. The
 * inline lane of `agent_run` (tools/agent-run.ts) is the consumer. A separate
 * module rather than an export from agents.ts because tools are imported BY
 * agents.ts (via tools.ts), so importing agents.ts from a tool would be a
 * cycle.
 *
 * agents.ts replaces the map wherever it (re)builds the fleet. Readers must
 * treat a miss as "not runnable right now" (archived, mid-update, or deleted) —
 * the same answer the background-runs enqueue route gives for an unknown slug.
 *
 * Entries are stored as `unknown`: callers cast to the narrow surface they
 * use (the same pattern background-runs.ts applies to `agent.stream`), which
 * keeps this module free of framework imports.
 */

let liveAgents: ReadonlyMap<string, unknown> = new Map();

export function setLiveAgents(agents: ReadonlyMap<string, unknown>): void {
  liveAgents = agents;
}

export function getLiveAgent(slug: string): unknown {
  return liveAgents.get(slug);
}

/**
 * The whole registry, for callers that need to enumerate the fleet — the
 * `agent_run` denial messages list the agents the acting user may dispatch to,
 * so an agent that carries no discovery tool (`agent_list` is admin-only) can
 * recover from a guessed slug instead of dead-ending.
 */
export function listLiveAgents(): ReadonlyMap<string, unknown> {
  return liveAgents;
}
