import type { WorkspaceRuntimeStatus } from "@/components/settings/use-active-workspace";

/**
 * One plain-language run state per workspace row in the switcher: is this
 * workspace's agent computer running, asleep, starting, broken, or missing.
 * Same vocabulary as the Settings → System header pill
 * (`runtimeRunState` in mastra-runtime-card.tsx) so the two surfaces never
 * disagree on what a state is called; this one collapses further because a
 * dropdown row has no room for the provider's deployment vocabulary.
 */
export type WorkspaceRunState = {
  /** Dictionary key for the label rendered next to the dot. */
  labelKey:
    | "Running"
    | "Asleep"
    | "Starting"
    | "Stopped"
    | "Attention needed"
    | "No agent computer";
  /** Tailwind classes for the status dot. */
  dot: string;
};

/**
 * Live sleep-state for the ACTIVE workspace only, from the shared
 * `/api/runtime/status` poll (RuntimeSleepProvider). It reads the provider's
 * real instance count, so where it is available it beats the DB flag.
 */
export type LiveRunState = {
  sleeping: boolean;
  starting: boolean;
  /**
   * True once the poll has actually observed the runtime with scale-to-zero
   * enabled. Until then (first tick pending, or a control plane running
   * always-on, with an idle setting of 0) the poll reports
   * `sleeping: false` unconditionally, which says nothing about the runtime —
   * fall back to the DB flag in that case.
   */
  known: boolean;
};

export function workspaceRunState(input: {
  status: WorkspaceRuntimeStatus;
  /**
   * `workspace_runtimes.sleeping` — set by the idle sweep / active-run guard
   * when the runtime is scaled to zero, cleared on wake, and reconciled
   * against the provider's instance count by every sweep tick. The other
   * (non-active) workspaces have nothing fresher than this.
   */
  sleeping: boolean;
  live?: LiveRunState | null;
}): WorkspaceRunState {
  const { status, sleeping, live } = input;
  if (status === "failed") {
    return { labelKey: "Attention needed", dot: "bg-rose-500" };
  }
  if (status === "absent") {
    return {
      labelKey: "No agent computer",
      dot: "border border-muted-foreground/50 bg-transparent",
    };
  }
  if (status === "provisioning" || (live?.known && live.starting)) {
    return { labelKey: "Starting", dot: "bg-amber-500" };
  }
  const asleep = live?.known ? live.sleeping : sleeping;
  return asleep
    ? { labelKey: "Asleep", dot: "bg-slate-400" }
    : { labelKey: "Running", dot: "bg-emerald-500" };
}

/**
 * A row for one of this Mac's agent computers in Agent OS Cloud's menu, inside
 * the Mac app (`readMacLocalComputers`). They all run in this Mac's copy:
 * while that is starting or stopped the row says so, whatever the computer
 * was when its row was last read.
 */
export function macComputerRunState(
  mac: "ready" | "starting" | "stopped" | "unavailable",
  computer: { status: WorkspaceRuntimeStatus; sleeping: boolean },
): WorkspaceRunState {
  if (mac === "starting") return { labelKey: "Starting", dot: "bg-amber-500" };
  if (mac === "stopped") return { labelKey: "Stopped", dot: "bg-slate-400" };
  return workspaceRunState(computer);
}

/**
 * The switcher's order: running agent computers first, then the rest, newest
 * first within each part. It reverses the `/api/admin/tenants` list, which is
 * oldest first, rather than sorting on dates: the `created_at` in that response
 * is the runtime row's whenever a runtime exists, not the tenant's.
 */
export function switcherOrder<T>(
  oldestFirst: readonly T[],
  runStateOf: (workspace: T) => WorkspaceRunState,
): T[] {
  const newestFirst = [...oldestFirst].reverse();
  const isRunning = (workspace: T) => runStateOf(workspace).labelKey === "Running";
  return [
    ...newestFirst.filter(isRunning),
    ...newestFirst.filter((workspace) => !isRunning(workspace)),
  ];
}
