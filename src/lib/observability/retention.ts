/**
 * Bounds for the per-workspace observability (trace) retention window.
 *
 * Split from `archive-sweep.ts` (which is `server-only`) so the API route and
 * tests can import the bounds without dragging the sweep in.
 *
 * The ceiling is a safety limit, not a preference. Unlike run logs — inert
 * files whose only cost is disk — the observability hot store is the thing
 * DuckDB queries under a 512 MiB budget, and query cost tracks TOTAL store
 * size because the tables are event-sourced. A 3.1 GB store is what made every
 * trace query on one busy agent computer fail, which is why the archive exists at all (see
 * docs/plans/observability-history.md). So the window a workspace may choose is
 * capped well below the log window, and the UI warns before the top of it.
 */

/** Fleet fallback when a workspace has not chosen (and the env var is unset). */
export const DEFAULT_OBSERVABILITY_RETENTION_DAYS = 30;

export const MIN_OBSERVABILITY_RETENTION_DAYS = 1;
export const MAX_OBSERVABILITY_RETENTION_DAYS = 90;

/** Above this the UI warns that the hot store may outgrow its query budget. */
export const OBSERVABILITY_RETENTION_WARN_DAYS = 60;

/** The fleet-wide default, from env, clamped to the allowed range. */
export function fleetObservabilityRetentionDays(): number {
  const raw = Number(process.env.OBSERVABILITY_RETENTION_DAYS ?? "");
  if (!Number.isFinite(raw)) return DEFAULT_OBSERVABILITY_RETENTION_DAYS;
  const floored = Math.floor(raw);
  if (floored < MIN_OBSERVABILITY_RETENTION_DAYS) return DEFAULT_OBSERVABILITY_RETENTION_DAYS;
  return Math.min(floored, MAX_OBSERVABILITY_RETENTION_DAYS);
}

/**
 * The window actually applied to a workspace: its own choice when set,
 * otherwise the fleet default.
 */
export function effectiveObservabilityRetentionDays(
  workspaceChoice: number | null | undefined,
): number {
  if (workspaceChoice == null) return fleetObservabilityRetentionDays();
  return Math.min(
    Math.max(workspaceChoice, MIN_OBSERVABILITY_RETENTION_DAYS),
    MAX_OBSERVABILITY_RETENTION_DAYS,
  );
}

/**
 * The floor of what a trace export can return: the oldest archived day when
 * the archive holds anything, else the start of the hot window.
 *
 * Quoted to the operator as guidance, never enforced as a date input's `min`.
 * The sweep skips sleeping workspaces, so a hot store can hold days OLDER
 * than its nominal window — days that are real and exportable and earlier
 * than this floor. A hard clamp would hide them, while an over-wide range
 * asked of the export costs nothing.
 */
export function earliestAvailableDay(
  archiveMinDay: string | null,
  retentionDays: number,
  now: Date = new Date(),
): string {
  const hotStart = new Date(now.getTime());
  hotStart.setUTCDate(hotStart.getUTCDate() - retentionDays);
  const hotStartDay = hotStart.toISOString().slice(0, 10);
  if (!archiveMinDay) return hotStartDay;
  return archiveMinDay < hotStartDay ? archiveMinDay : hotStartDay;
}
