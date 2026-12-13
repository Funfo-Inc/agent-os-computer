import { CronExpressionParser } from "cron-parser";

import type { TaskTicket } from "@/components/shell/types";

/**
 * Firing-time projection for the schedule calendar.
 *
 * Kept out of the view module so it can be tested: this is cron math with a
 * timezone rule that has already caused one production bug (a daily task
 * firing twice — see lib/tasks/cron.ts), so it should not live somewhere the
 * test runner cannot reach.
 */

/** Safety stop for dense crons (`* * * * *` would iterate forever otherwise). */
export const MAX_OCCURRENCES_PER_TICKET = 200;

/**
 * Every time this ticket fires in `(from, to]`, not just the next one. A
 * recurring routine is the normal case here, and a calendar that showed each
 * one only once couldn't show a cadence at all.
 *
 * Crons are parsed in UTC for the same reason the dispatcher does it: the
 * fields are stored as UTC, so reading them in the browser's timezone would
 * place every occurrence hours off.
 */
export function occurrencesWithin(ticket: TaskTicket, from: Date, to: Date): Date[] {
  if (ticket.trigger_kind === "drive_watch") return [];
  if (ticket.cron) {
    try {
      const iterator = CronExpressionParser.parse(ticket.cron, {
        currentDate: from,
        tz: "UTC",
      });
      const out: Date[] = [];
      for (let i = 0; i < MAX_OCCURRENCES_PER_TICKET; i += 1) {
        const next = iterator.next().toDate();
        if (next.getTime() > to.getTime()) break;
        out.push(next);
      }
      return out;
    } catch {
      return [];
    }
  }
  if (ticket.start_at) {
    const start = new Date(ticket.start_at);
    if (
      !Number.isNaN(start.getTime()) &&
      start.getTime() > from.getTime() &&
      start.getTime() <= to.getTime()
    ) {
      return [start];
    }
  }
  return [];
}
