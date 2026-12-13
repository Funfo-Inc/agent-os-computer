"use client";

import { CircleCheck, CircleX, Clock, RefreshCw } from "lucide-react";

import type { TaskPriority, TaskRunStatus } from "@/components/shell/types";
import { priorityLabel } from "@/components/tasks/task-formatters";
import { Badge } from "@/components/ui/badge";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function TaskPriorityBadge({ priority }: { priority: TaskPriority }) {
  const t = useT();
  return (
    <Badge
      variant={priority === "urgent" || priority === "high" ? "destructive" : "secondary"}
      className="shrink-0 rounded-full px-2 text-[10px]"
    >
      {t(priorityLabel(priority))}
    </Badge>
  );
}

export function TaskPriorityDot({ priority }: { priority: TaskPriority }) {
  const t = useT();
  return (
    <span
      className={cn(
        "size-2 shrink-0 rounded-full",
        priority === "urgent"
          ? "bg-red-500"
          : priority === "high"
            ? "bg-orange-500"
            : priority === "medium"
              ? "bg-yellow-500"
              : "bg-muted-foreground/40",
      )}
      title={t("{priority} priority", { priority: t(priorityLabel(priority)) })}
    />
  );
}

export function TaskRunStatusBadge({ status }: { status: TaskRunStatus }) {
  const t = useT();
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px]",
        status === "failed"
          ? "bg-destructive/10 text-destructive"
          : status === "succeeded"
            ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
            : "bg-muted text-muted-foreground",
      )}
    >
      {status === "running" ? (
        <RefreshCw className="size-3 animate-spin" />
      ) : status === "succeeded" ? (
        <CircleCheck className="size-3" />
      ) : status === "failed" ? (
        <CircleX className="size-3" />
      ) : (
        <Clock className="size-3" />
      )}
      {/* `pending` is a task waiting for its next run: "Scheduled", not on hold. */}
      {t(status === "pending" ? "Scheduled" : status)}
    </span>
  );
}
