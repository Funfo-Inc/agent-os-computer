/**
 * The manual "Update to latest" gate, as a pure decision so it can be tested
 * without a database or a box.
 *
 * Replacing the image restarts the container, and a restart ends every run on
 * it: a chat turn mid-stream, a background run, a scheduled task. The
 * automatic rollout already refuses to touch a busy tenant
 * (`image-rollout.ts`); this is the same refusal for the button a person
 * clicks — except a person may know better ("that run is wedged, restart it")
 * and can say so with `force`.
 */

/** What is in flight, from the two vantage points that can see it. */
export type ActiveWork = {
  /** `background_agent_runs` in an active status — chat turns and dispatches. */
  runs: number;
  /** `task_tickets` with `run_status = 'running'`. */
  tasks: number;
  /** The box's own count from `/admin/active-runs`; `null` when it cannot say
   * (asleep, an image too old to have the endpoint, a failed probe). */
  onBox: number | null;
};

/**
 * How many things a restart would end. The control-plane rows and the box's
 * count overlap — a background run IS a run on the box — so they are not
 * summed; the larger view wins. The box can see a run whose row has not been
 * written yet, and the rows can see a run the box has lost track of (the
 * zombie case the Restart button exists for), so neither alone is enough.
 */
export function activeWorkTotal(work: ActiveWork): number {
  return Math.max(work.runs + work.tasks, work.onBox ?? 0);
}

/** True when the update must be refused: something is running and the caller
 * did not say `force`. */
export function shouldBlockUpdate(work: ActiveWork, force: boolean): boolean {
  return !force && activeWorkTotal(work) > 0;
}
