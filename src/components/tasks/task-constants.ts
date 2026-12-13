import type { TaskPriority, TaskStatus } from "@/components/shell/types";

export const TASK_CRON_PRESETS: { id: string; label: string; expr: string | null }[] = [
  { id: "none", label: "One-shot", expr: null },
  { id: "hourly", label: "Every hour", expr: "0 * * * *" },
  { id: "every6h", label: "Every 6 hours", expr: "0 */6 * * *" },
  { id: "daily9", label: "Every day at 9am", expr: "0 9 * * *" },
  { id: "weekdays9", label: "Weekdays at 9am", expr: "0 9 * * 1-5" },
  { id: "weekly", label: "Mondays at 9am", expr: "0 9 * * 1" },
];

// Status is also the execution gate for agent tickets: schedules and drive
// watches only fire from In progress — Backlog pauses them, Done stops them.
export const TASK_COLUMNS: { id: TaskStatus; label: string; hint: string }[] = [
  { id: "backlog", label: "Backlog", hint: "Ideas and paused work — schedules don't run" },
  { id: "in_progress", label: "In progress", hint: "Active — scheduled runs fire" },
  { id: "done", label: "Done", hint: "Finished — schedules stop" },
];

export const TASK_PRIORITIES: TaskPriority[] = ["low", "medium", "high", "urgent"];

/**
 * The one column /hq/tasks lays out in: its header, the calendar, the lanes
 * and the list all sit in it, so on a wide window the title and the buttons
 * line up with the edges of what they act on.
 */
export const TASK_PAGE_COLUMN = "mx-auto w-full max-w-6xl";
