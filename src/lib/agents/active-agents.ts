/**
 * Which agents are busy right now, merged from the three places a turn can be
 * seen — `GET /api/agents/active-runs` and the org chart's running count.
 *
 *   - `background_agent_runs`: runs the control plane started (web chat,
 *     tasks, hand-offs).
 *   - `agent_turns`: `@agent` in HQ groups, project discussions and tickets
 *     on the turn engine, which never writes a run row.
 *   - the agent computer itself (`GET /admin/agents/active`, runtime
 *     ≥0.185.0): every turn it runs, including messaging-channel messages
 *     (Lark / Slack / Teams / LINE / Discord / iMessage / WeChat) and teammates
 *     called with `agent_run`, neither of which leaves a row anywhere.
 *
 * Pure so the rules can be tested; the route does the reading.
 */

export type ActiveAgentStatus = "running" | "queued" | "waiting_approval";

/**
 * Which status wins when one agent is busy in several places — the chart shows
 * one dot per agent, so a card running one turn while another queues reads as
 * running. Mirrors `ACTIVE_RUN_PRIORITY` in `/api/chat/sessions`.
 */
const STATUS_PRIORITY: Record<ActiveAgentStatus, number> = {
  queued: 1,
  waiting_approval: 2,
  running: 3,
};

/** A live turn's status as an activity dot; null once the turn is over. */
export function turnActivityStatus(status: string): ActiveAgentStatus | null {
  // `delivered` / `working`: the agent computer has the turn (the same pair the
  // idle sweep counts as busy). `queued` waits behind another agent's turn;
  // `ready` waits for the dispatcher.
  if (status === "delivered" || status === "working") return "running";
  if (status === "queued" || status === "ready") return "queued";
  return null;
}

/** Narrow a run row's status to an activity dot; null for anything else. */
export function runActivityStatus(status: string): ActiveAgentStatus | null {
  return status === "running" || status === "queued" || status === "waiting_approval" ? status : null;
}

/** Fold `[slug, status]` pairs into one status per agent, highest priority first. */
export function mergeActiveAgents(
  entries: Iterable<readonly [slug: string, status: ActiveAgentStatus]>,
): Record<string, ActiveAgentStatus> {
  const agents: Record<string, ActiveAgentStatus> = {};
  for (const [slug, status] of entries) {
    const prev = agents[slug];
    if (!prev || STATUS_PRIORITY[status] > STATUS_PRIORITY[prev]) agents[slug] = status;
  }
  return agents;
}

/**
 * When a poll may ask the agent computer who is busy.
 *
 * The question is a passive read, so it never wakes a sleeping agent computer
 * — but on one that auto-sleeps, every passive read may first cost a call to
 * the provider's management API, whose budget can be team-wide (the cloud
 * host's is 1000/hour). The chart polls every 10 s, so asking on
 * every poll would spend that budget for every open chart.
 *
 *   - `always`: an always-on agent computer. No provider call is needed, and
 *     this is where messaging channels live — they need a live listener.
 *   - `if-busy`: an auto-sleep one, asked only when a run row or a turn already
 *     shows work there. It is awake then (nothing to wake), and the run check
 *     that just ran has usually confirmed it, so the ask is free. With nothing
 *     in flight it is most often asleep, and an asleep box has no turns.
 *   - `never`: no agent computer, or one whose provider never sleeps (the
 *     local edition's), which this question was never asked of.
 *
 * `canSleep` is the provider's (`runtimeProviderCan(provider, "sleep")`), so
 * this stays a pure function.
 */
export function runtimeActivityAsk(runtime: {
  canSleep: boolean;
  autoSleepEnabled: boolean;
} | null): "always" | "if-busy" | "never" {
  if (!runtime || !runtime.canSleep) return "never";
  return runtime.autoSleepEnabled ? "if-busy" : "always";
}
