import type { TaskFolderNode, TaskPriority } from "@/components/shell/types";

import { TASK_CRON_PRESETS } from "@/components/tasks/task-constants";

export type TFunction = (key: string, values?: Record<string, string | number | null | undefined>) => string;

/**
 * Returns the English label (used as the dictionary key) for the given cron
 * expression, or the raw expression for unknown values. Callers must pass the
 * result through `t()` to localize.
 */
export function describeCron(expr: string | null): string {
  if (!expr) return "One-shot";
  const preset = TASK_CRON_PRESETS.find((p) => p.expr === expr);
  if (preset) return preset.label;
  return expr;
}

export function describeFolderTrigger(
  folders: TaskFolderNode[],
  folderId: string | null,
  t: TFunction,
): string {
  if (!folderId) return t("Drive watch");
  const folder = folders.find((node) => node.id === folderId);
  const path = folder?.path ?? "/?";
  return t("Drive: {path}", { path });
}

export function priorityLabel(priority: TaskPriority) {
  return priority[0].toUpperCase() + priority.slice(1);
}

export function formatTaskDate(value: string) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(value));
  } catch {
    return value;
  }
}

export function toDateTimeLocal(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
