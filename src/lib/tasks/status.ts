import type { TaskTicketStatus } from "@/lib/supabase/types";

/**
 * The board's three statuses. Status is not just a label: it gates execution.
 * A scheduled/watching agent ticket only fires while it is active
 * (`in_progress`); `backlog` pauses the schedule and `done` stops it — the
 * dispatchers in `run-due-agent-tickets.ts` skip everything else, and
 * `background-run-reconcile.ts` stops rescheduling a cron once the ticket is
 * `done`. Manual "run now" is the deliberate exception and ignores status.
 */
export const TASK_STATUSES: readonly TaskTicketStatus[] = [
  "backlog",
  "in_progress",
  "done",
];

/**
 * Statuses the automated dispatchers treat as runnable. `todo` is the
 * pre-collapse spelling of "active": rows keep it until the three-state
 * migration (20260729120000) is applied manually after deploy, and a scheduled
 * ticket sitting in the old ToDo column must not silently stop firing in that
 * window. Once the migration lands the value can no longer exist, so the extra
 * entry is inert.
 */
export const RUNNABLE_TASK_STATUSES: readonly string[] = ["in_progress", "todo"];

/**
 * Map a requested status onto the three-state model. Accepts the legacy
 * five-state spellings so older clients and runtime images keep working:
 * `todo` was "ready/active" → `in_progress`; `blocked` was "don't work on
 * this" → `backlog` (paused). Returns null for anything unrecognized so
 * callers can fall back to their own default.
 */
export function normalizeTaskStatus(value: unknown): TaskTicketStatus | null {
  if (typeof value !== "string") return null;
  if ((TASK_STATUSES as readonly string[]).includes(value)) {
    return value as TaskTicketStatus;
  }
  if (value === "todo") return "in_progress";
  if (value === "blocked") return "backlog";
  return null;
}

/**
 * Whether a change closes a task for a person: the status steps into done and
 * the task is a person's when the change is saved. The person who asked for it
 * then hears it (`notifyTaskCompleted`); an agent's task reports its own runs.
 */
export function closesTaskForPerson({
  fromStatus,
  toStatus,
  assigneeType,
}: {
  fromStatus: string | null | undefined;
  toStatus: string | null | undefined;
  assigneeType: string | null | undefined;
}): boolean {
  return assigneeType === "user" && toStatus === "done" && fromStatus !== "done";
}
