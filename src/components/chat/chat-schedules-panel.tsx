"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  MoreVertical,
  Pause,
  Pencil,
  Play,
  Repeat2,
  RotateCw,
  Trash2,
} from "lucide-react";
import * as React from "react";

import { SCHEDULE_TASK_PARAM } from "@/components/chat/slash-command-templates";
import { buildModuleUrl, tasksCanonicalPath, updateShellUrl } from "@/components/shell/navigation";
import type { TaskTicket } from "@/components/shell/types";
import { CronBuilderDialog, humanizeCron } from "@/components/tasks/cron-builder";
import { formatTaskDate } from "@/components/tasks/task-formatters";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { tasksKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";
import { cn } from "@/lib/utils";

/**
 * A schedule — an agent-assigned board Task with a `cron` and/or a pending
 * `start_at` (docs/architecture/projects.md §7.3). Matches the runtime list
 * route's `scheduledOnly` filter, so this tab and the agent's
 * `task_manage` tool see the same set. Drive watchers and one-shots that
 * already ran (start_at cleared) are not schedules.
 */
export function isAgentSchedule(ticket: TaskTicket, agentSlug: string): boolean {
  if (ticket.assignee_type !== "agent" || ticket.trigger_kind !== "schedule") return false;
  if (!ticket.cron && !ticket.start_at) return false;
  return (
    ticket.assignee_agent?.slug === agentSlug ||
    ticket.assignees.some((assignee) => assignee.agent?.slug === agentSlug)
  );
}

/** Running schedules first, soonest next run first; paused/stopped last. */
function compareSchedules(a: TaskTicket, b: TaskTicket): number {
  const activeA = a.status === "in_progress" ? 0 : 1;
  const activeB = b.status === "in_progress" ? 0 : 1;
  if (activeA !== activeB) return activeA - activeB;
  const nextA = a.start_at ? Date.parse(a.start_at) : Number.POSITIVE_INFINITY;
  const nextB = b.start_at ? Date.parse(b.start_at) : Number.POSITIVE_INFINITY;
  if (nextA !== nextB) return nextA - nextB;
  return a.title.localeCompare(b.title);
}

/** Recent edits and runs, never the future date of the next scheduled run. */
function taskActivityTime(task: TaskTicket): number {
  return Math.max(...[task.updated_at, task.last_run_at, task.created_at].map((value) => Date.parse(value ?? "") || 0));
}

/**
 * The "Scheduled tasks" tab in chat and on the agent profile: every scheduled run of
 * the selected agent, in one list. The chat rail orders it by latest activity,
 * the profile by what runs next (docs/tasks.md).
 * Reads `GET /api/tasks` through the shared `tasksKeys.list` cache, so edits
 * here and on the task list at /hq/tasks stay in step, and writes through the
 * same UI routes that list uses (same access rules).
 */
export function ChatSchedulesPanel({
  agentSlug,
  canRunAgent,
  layout = "rail",
  onNavigate,
}: {
  agentSlug: string | undefined;
  canRunAgent: boolean;
  layout?: "rail" | "page" | "preview";
  /** Dismiss the floating rail so the destination is usable on small screens. */
  onNavigate?: () => void;
}) {
  const t = useT();
  const fetchJson = useWorkspaceJsonFetcher();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const [editing, setEditing] = React.useState<TaskTicket | null>(null);
  const [deleting, setDeleting] = React.useState<TaskTicket | null>(null);
  const [expanded, setExpanded] = React.useState(false);
  const isPage = layout === "page";
  const isPreview = layout === "preview";
  const listClassName = isPage
    ? "grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-3"
    : "space-y-2";

  const tasksQuery = useQuery({
    queryKey: tasksKeys.list(workspaceSlug),
    queryFn: ({ signal }) => fetchJson<{ tickets?: TaskTicket[] }>("/api/tasks", { signal }),
    enabled: Boolean(agentSlug),
  });
  const schedules = React.useMemo(() => {
    if (!agentSlug) return [];
    return (tasksQuery.data?.tickets ?? [])
      .filter((ticket) => isAgentSchedule(ticket, agentSlug))
      .sort(compareSchedules);
  }, [agentSlug, tasksQuery.data?.tickets]);
  const railTasks = React.useMemo(
    () => [...schedules].sort((a, b) => taskActivityTime(b) - taskActivityTime(a)),
    [schedules],
  );

  const invalidate = React.useCallback(
    () => queryClient.invalidateQueries({ queryKey: tasksKeys.all }),
    [queryClient],
  );

  const request = React.useCallback(
    async (path: string, init: RequestInit) => {
      const res = await apiFetch(path, init);
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || `${res.status}`);
      }
      return res;
    },
    [apiFetch],
  );

  const alertError = React.useCallback(
    (err: unknown) => {
      globalThis.alert?.(
        t("Couldn't update task: {error}", {
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    },
    [t],
  );

  const patchMutation = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      request(`/api/tasks/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    onSuccess: invalidate,
    onError: alertError,
  });

  const runMutation = useMutation({
    mutationFn: (id: string) =>
      request(`/api/tasks/${encodeURIComponent(id)}/run`, { method: "POST" }),
    onSuccess: invalidate,
    onError: alertError,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) =>
      request(`/api/tasks/${encodeURIComponent(id)}`, { method: "DELETE" }),
    onSuccess: async (_res, id) => {
      queryClient.setQueryData<{ tickets?: TaskTicket[] }>(
        tasksKeys.list(workspaceSlug),
        (current) => ({ tickets: (current?.tickets ?? []).filter((entry) => entry.id !== id) }),
      );
      setDeleting(null);
      await invalidate();
    },
    onError: alertError,
  });

  if (!agentSlug) {
    return (
      <div className="px-6 py-8 text-center text-[11px] text-muted-foreground">
        {t("Choose an agent from the left sidebar to see its tasks.")}
      </div>
    );
  }

  // The composer offers scheduling. Only existing tasks (or a load error)
  // need their own section on the agent landing page.
  if (isPreview && !tasksQuery.error && schedules.length === 0) return null;

  const emptyTasks = (
    <p className={cn("text-muted-foreground", isPage ? "py-3 text-sm leading-6" : "py-2 text-center text-xs leading-5")}>
      {t("No scheduled tasks yet")}
    </p>
  );
  const emptyRailTasks = (
    <div className="flex flex-col items-center gap-3 px-3 py-6 text-center">
      <div className="flex size-12 items-center justify-center rounded-xl bg-muted/60 text-muted-foreground">
        <CalendarClock className="size-6" aria-hidden />
      </div>
      <p className="max-w-48 text-[11px] leading-relaxed text-muted-foreground">
        {!canRunAgent
          ? t("You don't have permission to run this agent.")
          : t("Tell your agent what to do and when to run it.")}
      </p>
      {canRunAgent && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 text-[11px]"
          onClick={() => {
            const href = `${buildModuleUrl(workspaceSlug, "chat", "Direct messages")}?${new URLSearchParams({ agent: agentSlug, [SCHEDULE_TASK_PARAM]: "1" })}`;
            onNavigate?.();
            updateShellUrl(href);
          }}
        >
          {t("Set up a task")}
        </Button>
      )}
    </div>
  );

  const renderRow = (schedule: TaskTicket) => (
    <ScheduleRow
      key={schedule.id}
      schedule={schedule}
      busy={
        (patchMutation.isPending && patchMutation.variables?.id === schedule.id) ||
        (runMutation.isPending && runMutation.variables === schedule.id)
      }
      canRun={canRunAgent}
      layout={layout}
      onToggle={() =>
        patchMutation.mutate({
          id: schedule.id,
          body: { status: schedule.status === "in_progress" ? "backlog" : "in_progress" },
        })
      }
      onRunNow={() => runMutation.mutate(schedule.id)}
      onEditSchedule={() => setEditing(schedule)}
      onOpen={() =>
        updateShellUrl(`${tasksCanonicalPath(workspaceSlug)}/${encodeURIComponent(schedule.id)}`)
      }
      onDelete={() => setDeleting(schedule)}
    />
  );

  return (
    <>
      {isPreview ? (
        <section aria-label={t("Scheduled tasks")} className="space-y-2 @container/tasks">
          <div className="flex items-center justify-center gap-3">
            <h2 className="text-xs font-medium text-muted-foreground">
              {t("Scheduled tasks")}
              {!tasksQuery.isLoading && !tasksQuery.error && schedules.length > 0 && (
                <span className="ml-2 tabular-nums">{schedules.length}</span>
              )}
            </h2>
            {schedules.length > 3 && (
              <Button size="xs" variant="ghost" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                {t(expanded ? "Show less" : "View all")}
                {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
              </Button>
            )}
          </div>
          {tasksQuery.isLoading ? (
            <div className="flex justify-center py-4">
              <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
            </div>
          ) : tasksQuery.error ? (
            <p className="text-center text-xs text-destructive">{t("Couldn't load tasks.")}</p>
          ) : schedules.length > 0 ? (
            <ul className="grid gap-3 @xl/tasks:grid-cols-3">
              {(expanded ? schedules : schedules.slice(0, 3)).map(renderRow)}
            </ul>
          ) : (
            emptyTasks
          )}
        </section>
      ) : isPage ? (
        tasksQuery.isLoading ? (
          <div className="flex justify-center py-6">
            <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
          </div>
        ) : tasksQuery.error ? (
          <p className="py-4 text-sm text-destructive">{t("Couldn't load tasks.")}</p>
        ) : (
          <PageTaskSection title={t("Scheduled tasks")} count={schedules.length}>
            {schedules.length > 0 ? (
              <ul className={listClassName}>{schedules.map(renderRow)}</ul>
            ) : emptyTasks}
          </PageTaskSection>
        )
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1">
            <ScrollArea className="h-full">
              {tasksQuery.isLoading ? (
                <div className="flex justify-center py-6">
                  <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
                </div>
              ) : tasksQuery.error ? (
                <p className="px-3 py-4 text-center text-[11px] text-destructive">
                  {t("Couldn't load tasks.")}
                </p>
              ) : (
                <div className="p-3">
                  {railTasks.length > 0 ? (
                    <ul className={listClassName}>{railTasks.map(renderRow)}</ul>
                  ) : emptyRailTasks}
                </div>
              )}
            </ScrollArea>
          </div>
        </div>
      )}

      <CronBuilderDialog
        open={editing !== null}
        initialCron={editing?.cron ?? null}
        onOpenChange={(next) => {
          if (!next) setEditing(null);
        }}
        onCommit={(cron) => {
          if (!editing) return;
          // Clearing the cron keeps the pending one-time run (start_at).
          patchMutation.mutate({ id: editing.id, body: { cron } });
          setEditing(null);
        }}
      />

      <Dialog
        open={deleting !== null}
        onOpenChange={(next) => {
          if (!next) setDeleting(null);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("Delete task?")}</DialogTitle>
            <DialogDescription>
              {t("“{title}” will stop running, and its comments will be deleted.", {
                title: deleting?.title ?? "",
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              {t("Cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() => deleting && deleteMutation.mutate(deleting.id)}
            >
              {deleteMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {t("Delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function PageTaskSection({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={title} className="min-w-0 space-y-3">
      <header className="flex items-center justify-between gap-3 border-b pb-3">
        <h3 className="text-sm font-medium">{title}</h3>
        <span className="text-xs tabular-nums text-muted-foreground">{count}</span>
      </header>
      {children}
    </section>
  );
}

function ScheduleRow({
  schedule,
  busy,
  canRun,
  layout,
  onToggle,
  onRunNow,
  onEditSchedule,
  onOpen,
  onDelete,
}: {
  schedule: TaskTicket;
  busy: boolean;
  canRun: boolean;
  layout: "rail" | "page" | "preview";
  onToggle: () => void;
  onRunNow: () => void;
  onEditSchedule: () => void;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const t = useT();
  const isPage = layout === "page";
  const active = schedule.status === "in_progress";
  const running = schedule.run_status === "running";
  const failed = schedule.run_status === "failed";
  // The rail is narrow: the viewer's clock only, the UTC form in the tooltip.
  const cadence = schedule.cron
    ? humanizeCron(schedule.cron, t, { localTime: true })
    : t("One-shot");
  const cadenceFull = schedule.cron ? humanizeCron(schedule.cron, t) : undefined;
  const next = running
    ? t("Running now")
    : !active
      ? schedule.status === "done"
        ? t("Stopped")
        : t("Paused")
      : schedule.start_at
        ? t("Next: {time}", { time: formatTaskDate(schedule.start_at) })
        : t("Scheduled");
  const CadenceIcon = schedule.cron ? Repeat2 : CalendarClock;

  return (
    <li
      className="group/schedule relative rounded-xl border bg-background transition-colors hover:border-muted-foreground/30"
      aria-busy={busy}
    >
      <button
        type="button"
        onClick={onOpen}
        className="flex h-full w-full min-w-0 flex-col rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        title={schedule.title}
      >
        <span className="block w-full flex-1 space-y-2 px-3 pb-2.5 pt-3">
          <span
            className={cn(
              "block line-clamp-3 break-words pr-5 font-medium leading-5",
              isPage ? "text-sm" : "text-[12px]",
              !active && !running && "text-muted-foreground",
            )}
          >
            {schedule.title}
          </span>
          <span className={cn("flex items-start gap-1.5 leading-4 text-muted-foreground", isPage ? "text-xs" : "text-[11px]")} title={cadenceFull}>
            <CadenceIcon className="mt-0.5 size-3 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{cadence}</span>
          </span>
        </span>
        <span className="block w-full space-y-1.5 rounded-b-xl border-t bg-muted/30 px-3 py-2">
          <span className={cn("flex items-start gap-1.5 leading-4 text-muted-foreground", isPage ? "text-xs" : "text-[11px]")}>
            {running ? (
              <Loader2 className="mt-0.5 size-3 shrink-0 animate-spin text-sky-500" aria-hidden />
            ) : (
              <span className="flex h-4 w-3 shrink-0 items-center justify-center" aria-hidden>
                <span className={cn("size-1.5 rounded-full", active ? "bg-emerald-500" : "bg-muted-foreground/40")} />
              </span>
            )}
            <span className={cn("min-w-0 break-words", (active || running) && "text-foreground/80")}>{next}</span>
          </span>
          {failed ? (
            <span
              className={cn("flex items-start gap-1.5 leading-4 text-destructive", isPage ? "text-xs" : "text-[11px]")}
              title={schedule.last_run_error ?? undefined}
            >
              <AlertCircle className="mt-0.5 size-3 shrink-0" aria-hidden />
              <span className="min-w-0 line-clamp-2 break-words">
                {schedule.last_run_error
                  ? t("Last run failed: {error}", { error: schedule.last_run_error })
                  : t("Last run failed")}
              </span>
            </span>
          ) : null}
        </span>
      </button>
      {busy ? (
        <Loader2 className="absolute right-2 top-3.5 size-3.5 animate-spin text-muted-foreground" aria-hidden />
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                aria-label={t("Task actions")}
                title={t("Task actions")}
                className="absolute right-1.5 top-2 inline-flex size-6 items-center justify-center rounded-md text-muted-foreground/70 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[popup-open]:bg-muted"
              />
            }
          >
            <MoreVertical className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem onClick={onToggle} disabled={!canRun && !active}>
              {active ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
              {active ? t("Pause") : t("Resume")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onRunNow} disabled={!canRun || running}>
              <RotateCw className="size-3.5" />
              {t("Run now")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onEditSchedule}>
              <Pencil className="size-3.5" />
              {t("Edit task")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onOpen}>
              <ExternalLink className="size-3.5" />
              {t("Open task")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={onDelete}>
              <Trash2 className="size-3.5" />
              {t("Delete")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  );
}
