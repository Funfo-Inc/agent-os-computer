import { z } from "zod";

import { clockTime, isWithinWorkingHours, timeZoneName } from "./sleep-schedule";

/**
 * The hours an awake agent computer may restart for an automatic update
 * (Settings → Agent computer → Update time). `null` means any time: the
 * rollout updates at the first idle moment, as it always has. Stored in
 * `workspace_runtimes.auto_update_window`.
 *
 * Only automatic restarts wait for the window. A sleeping computer is staged
 * at any hour (the new image boots on its next wake, which adds no restart),
 * and Update now works at any time.
 */

/**
 * The rollout cron ticks every 10 minutes and restarts at most one awake
 * computer per tick, so a shorter window could pass without a turn.
 */
export const MIN_UPDATE_WINDOW_MINUTES = 60;

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** Length of the window in minutes; a window may run past midnight. */
export function updateWindowMinutes(window: { startTime: string; endTime: string }): number {
  return (minutesOf(window.endTime) - minutesOf(window.startTime) + 1440) % 1440;
}

export const updateWindowSchema = z.object({
  timeZone: timeZoneName,
  startTime: clockTime,
  endTime: clockTime,
}).strict().refine((window) => updateWindowMinutes(window) >= MIN_UPDATE_WINDOW_MINUTES, {
  message: "Choose a window of at least one hour.",
  path: ["endTime"],
});

export type UpdateWindow = z.infer<typeof updateWindowSchema>;

export function defaultUpdateWindow(timeZone: string): UpdateWindow {
  return { timeZone, startTime: "00:00", endTime: "05:00" };
}

const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];

/** Wall-clock check in the window's own zone, across midnight and DST. */
export function isWithinUpdateWindow(window: UpdateWindow, now = new Date()): boolean {
  return isWithinWorkingHours({ ...window, days: EVERY_DAY, allDay: false }, now);
}

/**
 * May the rollout restart this awake computer now? A stored value that doesn't
 * parse fails safe: no automatic restart (Update now still works), rather than
 * a restart in hours the owner ruled out.
 */
export function mayRestartForUpdate(raw: unknown, now = new Date()): boolean {
  if (raw == null) return true;
  const parsed = updateWindowSchema.safeParse(raw);
  return parsed.success && isWithinUpdateWindow(parsed.data, now);
}

/** The stored value for display: `null` when unset or unreadable. */
export function readUpdateWindow(raw: unknown): UpdateWindow | null {
  const parsed = updateWindowSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/**
 * True when a query failed only because `auto_update_window` doesn't exist
 * yet: the app deploys before its migration is applied, and until then every
 * computer keeps updating at any time.
 */
export function isMissingUpdateWindowColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const message = error.message ?? "";
  return error.code === "42703"
    || (/auto_update_window/.test(message) && /does not exist|schema cache/.test(message));
}
