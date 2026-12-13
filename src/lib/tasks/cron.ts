import { CronExpressionParser } from "cron-parser";

import { RUNNABLE_TASK_STATUSES } from "@/lib/tasks/status";

/**
 * Helpers around `cron-parser` for the task scheduler.
 *
 * - `parseTaskCron(input)` returns the canonical cron string when the
 *   value is a valid 5-field expression, otherwise `null`. Empty
 *   strings, whitespace-only strings, and non-strings normalize to
 *   `null` ("clear the schedule").
 * - `nextCronOccurrence(cron, after)` returns the next firing time as
 *   an ISO string, or `null` if the expression is malformed.
 *
 * We intentionally restrict to standard 5-field cron (minute, hour,
 * day-of-month, month, day-of-week). cron-parser also accepts a
 * 6-field variant with seconds, but exposing seconds on a per-minute
 * scheduler would mislead users.
 */

const FIVE_FIELD_RE = /^\s*\S+\s+\S+\s+\S+\s+\S+\s+\S+\s*$/;

export function parseTaskCron(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (trimmed.length === 0) return null;
  if (!FIVE_FIELD_RE.test(trimmed)) return null;
  try {
    CronExpressionParser.parse(trimmed, { strict: false });
    return trimmed;
  } catch {
    return null;
  }
}

export function nextCronOccurrence(
  cron: string,
  after: Date = new Date(),
): string | null {
  if (!parseTaskCron(cron)) return null;
  try {
    // Task crons are stored and displayed in UTC, so the parse must pin tz:
    // without it cron-parser reads the fields in the *process's* timezone,
    // and this helper runs wherever the re-arm happens — Vercel (UTC) but
    // also a dev machine (JST) sharing the same database. An unpinned parse
    // let the two writers alternate a daily `0 14 * * *` between 14:00 UTC
    // and 14:00 JST, firing the task twice a day.
    const it = CronExpressionParser.parse(cron, { currentDate: after, tz: "UTC" });
    return it.next().toDate().toISOString();
  } catch {
    return null;
  }
}

/**
 * What counts as a schedule — the rows the chat page's Schedules tab and the
 * `task_manage` tool act on: an agent's schedule-triggered ticket with a
 * `cron` or a pending `start_at`. `trigger_kind` alone is not enough: it
 * defaults to 'schedule' on every ticket that isn't a Drive watcher, plain
 * board Tasks included. The runtime list route's `scheduledOnly` filter is the
 * same rule written as a query.
 */
export function isAgentSchedule(ticket: {
  assignee_type: string;
  trigger_kind: string;
  cron: string | null;
  start_at: string | null;
}): boolean {
  return (
    ticket.assignee_type === "agent" &&
    ticket.trigger_kind === "schedule" &&
    (ticket.cron !== null || ticket.start_at !== null)
  );
}

/**
 * The `start_at` a cron ticket needs when it is switched back on, or null to
 * leave it alone. A paused (`backlog`) or stopped (`done`) ticket keeps the
 * `start_at` it had when it was switched off, and the dispatcher fires
 * anything whose `start_at` has passed — so without a re-seed, resuming a
 * schedule after a missed occurrence runs the agent at once, unattended,
 * instead of at the next scheduled time. Only a move from a non-runnable to a
 * runnable status counts; a `start_at` still in the future is kept.
 */
export function startAtOnReactivation(input: {
  fromStatus: string;
  toStatus: string | undefined;
  cron: string | null;
  startAt: string | null;
  now?: Date;
}): string | null {
  const { fromStatus, toStatus, cron, startAt, now = new Date() } = input;
  if (!cron || toStatus === undefined) return null;
  if (!RUNNABLE_TASK_STATUSES.includes(toStatus)) return null;
  if (RUNNABLE_TASK_STATUSES.includes(fromStatus)) return null;
  if (startAt && Date.parse(startAt) > now.getTime()) return null;
  return nextCronOccurrence(cron, now);
}

/**
 * Agent-facing guard for the runtime task routes: `parseTaskCron` /
 * `isoOrNull` read an unparseable value as "clear it", which is right for the
 * UI's clear buttons but turns an agent's typo (`0 9 * *`, `next monday`) into
 * a schedule that silently never fires. Returns an actionable error when a
 * non-empty `cron` / `start_at` in `body` did not survive parsing, else null.
 */
export function invalidScheduleInput(
  body: Record<string, unknown> | null,
  parsedCron: string | null,
  parsedStartAt: string | null,
): string | null {
  const rawCron = body?.cron;
  if (typeof rawCron === "string" && rawCron.trim() && !parsedCron) {
    return `cron \`${rawCron.trim()}\` is not a valid 5-field expression (minute hour day-of-month month day-of-week, UTC), e.g. \`0 9 * * 1-5\``;
  }
  const rawStart = body?.start_at;
  if (typeof rawStart === "string" && rawStart.trim() && !parsedStartAt) {
    return `start_at \`${rawStart.trim()}\` is not an ISO-8601 time, e.g. \`2026-11-01T09:00:00Z\``;
  }
  return null;
}
