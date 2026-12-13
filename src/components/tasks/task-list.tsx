"use client";

import {
  Activity,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Folder,
  MessageSquareText,
  User,
} from "lucide-react";
import * as React from "react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { TasksIcon } from "@/components/icons/emblems";
import type { TaskAssigneeMember, TaskStatus, TaskTicket } from "@/components/shell/types";
import {
  memberShortName,
  taskAssigneeKey,
  taskAssigneeSelectionFromTicket,
} from "@/components/tasks/assignees";
import {
  TaskPriorityBadge,
  TaskPriorityDot,
  TaskRunStatusBadge,
} from "@/components/tasks/task-badges";
import { humanizeCron } from "@/components/tasks/cron-builder";
import { TASK_COLUMNS, TASK_PAGE_COLUMN } from "@/components/tasks/task-constants";
import { formatTaskDate, type TFunction } from "@/components/tasks/task-formatters";
import { isAgentTicket, isTaskOverdue, taskDue } from "@/components/tasks/task-groups";
import { TaskMemberAvatar, resolveTaskMember } from "@/components/tasks/task-members";
import { compareTasksByUrgency } from "@/components/tasks/task-schedule-view";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Active work first, paused second, records last. */
const LIST_GROUP_ORDER: TaskStatus[] = ["in_progress", "backlog", "done"];

/**
 * The one date a task has: an agent's next run, or the day a person's task is
 * due (late, in red). Null when it has neither.
 */
function taskWhen(ticket: TaskTicket, t: TFunction, now: Date): { text: string | null; alert: boolean } {
  if (ticket.trigger_kind === "drive_watch") return { text: t("Drive watch"), alert: false };
  if (isAgentTicket(ticket)) {
    return { text: ticket.start_at ? formatTaskDate(ticket.start_at) : null, alert: false };
  }
  const due = taskDue(ticket);
  if (!due) return { text: null, alert: false };
  const time = formatTaskDate(due.toISOString());
  const overdue = isTaskOverdue(ticket, now);
  return { text: overdue ? t("Overdue: {time}", { time }) : t("Due {time}", { time }), alert: overdue };
}

/** Who a task is with, as pictures and names: the first `max`, then "+N". */
function TaskAssigneeChips({
  ticket,
  memberById,
  max,
}: {
  ticket: TaskTicket;
  memberById: Map<string, TaskAssigneeMember>;
  max: number;
}) {
  const t = useT();
  const selections = taskAssigneeSelectionFromTicket(ticket);
  if (selections.length === 0) {
    return (
      <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted px-2 py-1">
        <User className="size-3" />
        <span className="truncate">{t("Unassigned")}</span>
      </span>
    );
  }
  return (
    <>
      {selections.slice(0, max).map((assignee) => {
        const agent =
          assignee.type === "agent"
            ? ticket.assignees?.find((entry) => entry.agent_id === assignee.id)?.agent ??
              (ticket.assignee_agent?.id === assignee.id ? ticket.assignee_agent : null)
            : null;
        const member = assignee.type === "user" ? resolveTaskMember(assignee.id, memberById) : null;
        const name =
          assignee.type === "agent"
            ? agent?.name ?? t("Agent")
            : memberById.get(assignee.id)
              ? memberShortName(memberById.get(assignee.id)!)
              : t("Someone");
        return (
          <span
            key={taskAssigneeKey(assignee)}
            className="inline-flex min-w-0 max-w-[160px] items-center gap-1.5 rounded-full bg-muted py-0.5 pl-0.5 pr-2"
          >
            {assignee.type === "agent" ? (
              <span aria-hidden="true" className="inline-flex size-5 shrink-0 items-center justify-center overflow-hidden">
                <AgentAvatar slug={agent?.slug} name={name} px={20} tight className="size-full!" />
              </span>
            ) : (
              <TaskMemberAvatar member={member} label={name} className="size-5 shrink-0" />
            )}
            <span className="truncate">{name}</span>
          </span>
        );
      })}
      {selections.length > max ? (
        <span className="inline-flex shrink-0 items-center rounded-full bg-muted px-2 py-1">
          +{selections.length - max}
        </span>
      ) : null}
    </>
  );
}

export function TaskTicketCard({
  ticket,
  memberById,
  onOpen,
  onMove,
}: {
  ticket: TaskTicket;
  memberById: Map<string, TaskAssigneeMember>;
  onOpen: () => void;
  onMove: (status: TaskStatus) => void;
}) {
  const t = useT();
  const when = taskWhen(ticket, t, new Date());
  const currentColumn = TASK_COLUMNS.find((column) => column.id === ticket.status);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
      className="w-full cursor-pointer rounded-lg border bg-background p-3 text-left shadow-sm transition-colors hover:border-sidebar-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 text-sm font-medium">{ticket.title}</div>
          {ticket.description ? (
            <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{ticket.description}</p>
          ) : null}
        </div>
        <TaskPriorityBadge priority={ticket.priority} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
        <TaskAssigneeChips ticket={ticket} memberById={memberById} max={3} />
        {ticket.trigger_kind === "drive_watch" ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-1">
            <Folder className="size-3" />
            {t("Drive watch")}
          </span>
        ) : (
          <>
            {when.text ? (
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full bg-muted px-2 py-1",
                  when.alert && "bg-destructive/10 text-destructive",
                )}
              >
                <Clock className="size-3" />
                {when.text}
              </span>
            ) : null}
            {ticket.cron ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-1">
                <Activity className="size-3" />
                {humanizeCron(ticket.cron, t, { localTime: true })}
              </span>
            ) : null}
          </>
        )}
        {ticket.comment_count > 0 ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-1">
            <MessageSquareText className="size-3" />
            {ticket.comment_count}
          </span>
        ) : null}
        {ticket.run_status ? <TaskRunStatusBadge status={ticket.run_status} /> : null}
      </div>
      <div
        className="mt-2.5 flex items-center gap-2 border-t pt-2.5"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <TaskStatusDot status={ticket.status} />
          {t(currentColumn?.label ?? ticket.status)}
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                aria-label={t("Move to another status")}
                className="ml-auto inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              />
            }
          >
            {t("Move")}
            <ChevronRight className="size-3" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuGroup>
              <DropdownMenuLabel className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                {t("Move to")}
              </DropdownMenuLabel>
              {TASK_COLUMNS.map((column) => (
                <DropdownMenuItem
                  key={column.id}
                  disabled={column.id === ticket.status}
                  onClick={() => {
                    if (column.id !== ticket.status) onMove(column.id);
                  }}
                >
                  <TaskStatusDot status={column.id} />
                  <span className="truncate">{t(column.label)}</span>
                  {column.id === ticket.status ? (
                    <Check className="ml-auto size-3.5 text-muted-foreground" />
                  ) : null}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

function TaskStatusDot({ status }: { status: TaskStatus }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-2.5 shrink-0 rounded-full",
        status === "backlog" && "border-2 border-muted-foreground/40 bg-transparent",
        status === "in_progress" && "bg-amber-500",
        status === "done" && "bg-emerald-600",
      )}
    />
  );
}

export function TaskListView({
  tickets,
  loading,
  memberById,
  onOpen,
  onMove,
}: {
  tickets: TaskTicket[];
  loading: boolean;
  memberById: Map<string, TaskAssigneeMember>;
  onOpen: (ticketId: string) => void;
  onMove: (ticketId: string, status: TaskStatus) => void;
}) {
  const t = useT();
  // Status groups: In progress leads (the running work), then Backlog, with
  // Done last — records, not work, so it also starts collapsed. A status with
  // no tickets renders nothing at all; the empty-section placeholders were
  // pure noise. Rows inside a group keep the same urgency order the board
  // lanes use.
  const [collapsed, setCollapsed] = React.useState<Partial<Record<TaskStatus, boolean>>>({
    done: true,
  });
  const groups = React.useMemo(() => {
    const now = new Date();
    const byStatus = new Map<TaskStatus, TaskTicket[]>();
    for (const ticket of tickets) {
      const list = byStatus.get(ticket.status);
      if (list) list.push(ticket);
      else byStatus.set(ticket.status, [ticket]);
    }
    for (const list of byStatus.values()) {
      list.sort((a, b) => compareTasksByUrgency(a, b, now));
    }
    return LIST_GROUP_ORDER.flatMap((status) => {
      const column = TASK_COLUMNS.find((entry) => entry.id === status);
      const rows = byStatus.get(status);
      return column && rows?.length ? [{ column, rows }] : [];
    });
  }, [tickets]);
  const listGridClass =
    "grid min-w-[940px] grid-cols-[minmax(220px,1.7fr)_130px_160px_190px_minmax(120px,0.8fr)_110px] gap-3";

  // One collapsible header per status group, shared by both layouts below so
  // folding Done on a phone is the same gesture as on a desktop.
  const groupHeader = (
    column: (typeof TASK_COLUMNS)[number],
    count: number,
    className?: string,
  ) => {
    const isCollapsed = Boolean(collapsed[column.id]);
    return (
      <button
        type="button"
        aria-expanded={!isCollapsed}
        onClick={() => setCollapsed((prev) => ({ ...prev, [column.id]: !prev[column.id] }))}
        className={cn(
          "flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40",
          className,
        )}
      >
        <ChevronDown
          aria-hidden
          className={cn("size-3.5 shrink-0 transition-transform", isCollapsed && "-rotate-90")}
        />
        <TaskStatusDot status={column.id} />
        <span>{t(column.label)}</span>
        <span className="tabular-nums text-muted-foreground/60">{count}</span>
      </button>
    );
  };

  const emptyState = (
    <div className="flex min-h-[320px] flex-col items-center justify-center gap-3 p-8 text-center">
      <div className="flex size-11 items-center justify-center rounded-full bg-sidebar-primary/10 text-sidebar-primary">
        <TasksIcon className="size-5" />
      </div>
      <div>
        <div className="text-sm font-medium">{t("No tasks yet.")}</div>
        <p className="mt-1 text-xs text-muted-foreground">
          {t("Create one with New task, or ask an agent to put its work on a schedule.")}
        </p>
      </div>
    </div>
  );

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      {/* Phones: the same groups, as the board's cards. The six-column grid
          below needs 900px, which on a phone is a sideways scroll over a list
          of names — and the card already lays a ticket out for a narrow
          column. Both are in the DOM and CSS picks one, so a phone never
          flashes the grid first (docs/ui-mobile.md). */}
      <div className="flex flex-col gap-2 md:hidden">
        {loading ? (
          [0, 1, 2].map((idx) => <Skeleton key={idx} className="h-28 w-full rounded-lg" />)
        ) : groups.length === 0 ? (
          <div className="rounded-xl border bg-card">{emptyState}</div>
        ) : (
          groups.map(({ column, rows }) => (
            <React.Fragment key={column.id}>
              {groupHeader(column, rows.length, "rounded-md")}
              {!collapsed[column.id]
                ? rows.map((ticket) => (
                    <TaskTicketCard
                      key={ticket.id}
                      ticket={ticket}
                      memberById={memberById}
                      onOpen={() => onOpen(ticket.id)}
                      onMove={(status) => onMove(ticket.id, status)}
                    />
                  ))
                : null}
            </React.Fragment>
          ))
        )}
      </div>

      <div className={cn(TASK_PAGE_COLUMN, "overflow-x-auto overflow-y-hidden rounded-xl border bg-card max-md:hidden")}>
        <div className={cn(listGridClass, "border-b bg-muted/30 px-3 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground")}>
          <div>{t("Task")}</div>
          <div>{t("Status")}</div>
          <div>{t("Assignee")}</div>
          <div>{t("When")}</div>
          <div>{t("Schedule")}</div>
          <div className="text-right">{t("Run")}</div>
        </div>
        {loading ? (
          <div className="divide-y">
            {[0, 1, 2, 3, 4].map((idx) => (
              <div
                key={idx}
                className={cn(listGridClass, "px-3 py-3")}
              >
                <Skeleton className="h-4 w-4/5" />
                <Skeleton className="h-4 w-20" />
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-4 w-20" />
                <Skeleton className="h-4 w-20" />
                <Skeleton className="ml-auto h-4 w-16" />
              </div>
            ))}
          </div>
        ) : groups.length > 0 ? (
          <div className="divide-y">
            {groups.map(({ column, rows }) => (
              <React.Fragment key={column.id}>
                {groupHeader(column, rows.length, "bg-muted/20 hover:bg-muted/40")}
                {!collapsed[column.id]
                  ? rows.map((ticket) => (
                      <TaskListRow
                        key={ticket.id}
                        ticket={ticket}
                        memberById={memberById}
                        onOpen={() => onOpen(ticket.id)}
                        onMove={(status) => onMove(ticket.id, status)}
                      />
                    ))
                  : null}
              </React.Fragment>
            ))}
          </div>
        ) : (
          emptyState
        )}
      </div>
    </div>
  );
}

function TaskListRow({
  ticket,
  memberById,
  onOpen,
  onMove,
}: {
  ticket: TaskTicket;
  memberById: Map<string, TaskAssigneeMember>;
  onOpen: () => void;
  onMove: (status: TaskStatus) => void;
}) {
  const t = useT();
  const when = taskWhen(ticket, t, new Date());
  const statusLabel = TASK_COLUMNS.find((column) => column.id === ticket.status)?.label ?? ticket.status;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
      className="grid min-w-[940px] cursor-pointer grid-cols-[minmax(220px,1.7fr)_130px_160px_190px_minmax(120px,0.8fr)_110px] items-center gap-3 px-3 py-2.5 text-sm transition-colors hover:bg-muted/40"
    >
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-2">
          <TaskPriorityDot priority={ticket.priority} />
          <span className="truncate font-medium">{ticket.title}</span>
          {ticket.comment_count > 0 ? (
            <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
              <MessageSquareText className="size-3" />
              {ticket.comment_count}
            </span>
          ) : null}
        </div>
        {ticket.description ? (
          <p className="mt-0.5 truncate pl-4 text-xs text-muted-foreground">{ticket.description}</p>
        ) : null}
      </div>
      {/* The app's own menu, as on the task's page: never the browser's select. */}
      <div
        className="min-w-0"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                aria-label={t("Status: {status}", { status: t(statusLabel) })}
                className="flex h-8 w-full items-center gap-2 rounded-md border bg-background px-2.5 text-xs text-foreground shadow-sm transition-colors hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              />
            }
          >
            <TaskStatusDot status={ticket.status} />
            <span className="min-w-0 flex-1 truncate text-left">{t(statusLabel)}</span>
            <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-44">
            {TASK_COLUMNS.map((column) => (
              <DropdownMenuItem
                key={column.id}
                onClick={() => {
                  if (column.id !== ticket.status) onMove(column.id);
                }}
              >
                <TaskStatusDot status={column.id} />
                <span className="truncate">{t(column.label)}</span>
                {column.id === ticket.status ? (
                  <Check className="ml-auto size-3.5 text-muted-foreground" />
                ) : null}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="min-w-0 text-xs text-muted-foreground">
        <div className="flex max-w-full gap-1 overflow-hidden">
          <TaskAssigneeChips ticket={ticket} memberById={memberById} max={2} />
        </div>
      </div>
      <div className={cn("truncate text-xs text-muted-foreground", when.alert && "text-destructive")}>
        {when.text ?? "—"}
      </div>
      <div className="text-xs text-muted-foreground">
        {ticket.trigger_kind === "drive_watch" ? (
          <span className="inline-flex items-center gap-1">
            <Folder className="size-3" />
            <span className="truncate">{t("Watched folder")}</span>
          </span>
        ) : ticket.cron ? (
          <span className="inline-flex items-center gap-1">
            <Activity className="size-3" />
            <span className="truncate">{humanizeCron(ticket.cron, t, { localTime: true })}</span>
          </span>
        ) : isAgentTicket(ticket) ? (
          <span>{t("One-shot")}</span>
        ) : (
          // Nothing runs a person's task, so it has no schedule to name.
          <span>—</span>
        )}
      </div>
      <div className="flex justify-end">
        {ticket.run_status ? <TaskRunStatusBadge status={ticket.run_status} /> : (
          <span className="text-xs text-muted-foreground">—</span>
        )}
      </div>
    </div>
  );
}
