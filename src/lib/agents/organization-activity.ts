import type { ActiveAgentStatus } from "./active-agents";

export type AgentActivitySummary = {
  lastActiveAt: string | null;
  connectionIssue: boolean;
};

export function latestActivityTime(values: (string | null | undefined)[]): string | null {
  const times = values.map((value) => value ? Date.parse(value) : NaN).filter(Number.isFinite);
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}

export type OrganizationAgentStatus = {
  label: string;
  description: string;
  tone: "working" | "attention" | "ready" | "muted";
};

/** A loaded agent isn't necessarily working. Only the live run feed says that. */
export function organizationAgentStatus(input: {
  archived: boolean;
  live: boolean;
  active?: ActiveAgentStatus;
  activityState: "loading" | "ready" | "unavailable";
  summaryState: "loading" | "ready" | "unavailable";
  connectionIssue: boolean;
  sleeping: boolean;
  starting: boolean;
  runtimeLoading: boolean;
  runtimeOk: boolean;
}): OrganizationAgentStatus {
  if (input.archived) return { label: "Archived", description: "This agent is archived.", tone: "muted" };
  if (input.activityState === "ready") {
    if (input.active === "running") return { label: "Working", description: "This agent is working on a request.", tone: "working" };
    if (input.active === "waiting_approval") return { label: "Waiting for approval", description: "A request is waiting for approval.", tone: "attention" };
    if (input.active === "queued") return { label: "Queued", description: "A request is waiting to start.", tone: "muted" };
  }
  if (input.sleeping) return { label: "Asleep", description: "The agent computer is asleep.", tone: "muted" };
  if (input.starting) return { label: "Starting", description: "The agent computer is starting.", tone: "muted" };
  if (input.runtimeLoading || input.activityState === "loading" || input.summaryState === "loading") {
    return { label: "Checking…", description: "Checking agent activity.", tone: "muted" };
  }
  if (!input.runtimeOk || input.activityState === "unavailable" || input.summaryState === "unavailable") {
    return { label: "Unavailable", description: "Agent status could not be checked. It will refresh automatically.", tone: "muted" };
  }
  if (!input.live) return { label: "Needs attention", description: "This agent is not available on the agent computer. Open its settings to review it.", tone: "attention" };
  if (input.connectionIssue) return { label: "Needs attention", description: "A messaging connection needs attention. Open the agent's settings to review it.", tone: "attention" };
  return { label: "Ready", description: "This agent is available and has no active requests.", tone: "ready" };
}
