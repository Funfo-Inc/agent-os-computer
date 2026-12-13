"use client";

import { CronExpressionParser } from "cron-parser";
import { ChevronLeft, ChevronRight, CircleDashed, MessageSquareText, Repeat, TriangleAlert } from "lucide-react";
import * as React from "react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import type { TaskAssigneeMember, TaskTicket } from "@/components/shell/types";
import { memberShortName, taskAssigneeSelectionFromTicket } from "@/components/tasks/assignees";
import { humanizeCron } from "@/components/tasks/cron-builder";
import { TaskRunStatusBadge } from "@/components/tasks/task-badges";
import { TASK_PAGE_COLUMN } from "@/components/tasks/task-constants";
import { isAgentTicket, isTaskOverdue, taskDue } from "@/components/tasks/task-groups";
import { TaskMemberAvatar, resolveTaskMember } from "@/components/tasks/task-members";
import { occurrencesWithin } from "@/components/tasks/task-occurrences";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type CalendarScale = "day" | "week" | "month";

/** A calendar day collapses past this many chips into a "+N" line. */
const CHIP_CAP: Record<CalendarScale, number> = { day: 100, week: 8, month: 3 };
/** Below the width where the app's side panel gives way to the bottom bar. */
const PHONE_WIDTH_QUERY = "(max-width: 767px)";

/**
 * The schedule view: tasks organized by WHEN they fire and WHO runs them,
 * instead of a hand-maintained workflow status. Failed runs are pulled out of
 * the timeline into a pinned "Needs attention" strip, the
 * rest bucket by next occurrence (today / tomorrow / this week / later /
 * unscheduled), and a toggle regroups the same tickets into per-assignee
 * lanes. Recurring tickets sit at their NEXT firing — a daily digest is never
 * "done", so the interesting fact is when it runs again and how the last run
 * went.
 */

/**
 * When this ticket fires next, or null for "no schedule". Crons are stored
 * and dispatched in UTC (the dispatcher runs on UTC clocks), so the parse
 * must pin tz — the browser would otherwise read the fields in local time.
 */
export function taskNextOccurrence(ticket: TaskTicket, now: Date): Date | null {
  if (ticket.trigger_kind === "drive_watch") return null;
  if (ticket.cron) {
    try {
      return CronExpressionParser.parse(ticket.cron, { currentDate: now, tz: "UTC" })
        .next()
        .toDate();
    } catch {
      return null;
    }
  }
  if (ticket.start_at) {
    const start = new Date(ticket.start_at);
    if (!Number.isNaN(start.getTime()) && start.getTime() > now.getTime()) return start;
  }
  return null;
}

/** A failed last run needs a human before the schedule matters. */
export function taskNeedsAttention(ticket: TaskTicket): boolean {
  return ticket.run_status === "failed";
}

/**
 * Shared urgency order for task listings: needs-attention first, then by
 * soonest next occurrence, then recency. Status is deliberately not part of
 * it — tasks here are mostly scheduled agent routines, so "when does it fire
 * next" matters more than which column it sits in.
 */
export function compareTasksByUrgency(a: TaskTicket, b: TaskTicket, now: Date): number {
  const attentionDelta = Number(taskNeedsAttention(b)) - Number(taskNeedsAttention(a));
  if (attentionDelta !== 0) return attentionDelta;
  const nextA = taskNextOccurrence(a, now);
  const nextB = taskNextOccurrence(b, now);
  if (nextA && nextB) return nextA.getTime() - nextB.getTime();
  if (nextA) return -1;
  if (nextB) return 1;
  return (b.updated_at ?? "").localeCompare(a.updated_at ?? "");
}

type PrimaryAssignee =
  | { kind: "agent"; id: string; name: string; slug: string | null }
  | { kind: "user"; id: string; name: string }
  | { kind: "none" };

export function taskPrimaryAssignee(
  ticket: TaskTicket,
  memberById: Map<string, TaskAssigneeMember>,
): PrimaryAssignee {
  const selections = taskAssigneeSelectionFromTicket(ticket);
  // Agent first — it matches the API's notion of the primary assignee.
  const agent = selections.find((entry) => entry.type === "agent");
  if (agent) {
    const listed = ticket.assignees?.find((entry) => entry.agent_id === agent.id)?.agent;
    const primary = ticket.assignee_agent?.id === agent.id ? ticket.assignee_agent : null;
    return {
      kind: "agent",
      id: agent.id,
      name: listed?.name ?? primary?.name ?? ticket.assignee_agent?.name ?? "Agent",
      slug: listed?.slug ?? primary?.slug ?? null,
    };
  }
  const user = selections.find((entry) => entry.type === "user");
  if (user) {
    const member = memberById.get(user.id);
    return { kind: "user", id: user.id, name: member ? memberShortName(member) : user.id.slice(0, 8) };
  }
  return { kind: "none" };
}

type BucketId = "overdue" | "today" | "tomorrow" | "week" | "later" | "none" | "done";

function bucketFor(ticket: TaskTicket, next: Date | null, now: Date): BucketId {
  // A finished one-shot is history, not schedule.
  if (ticket.status === "done" && !ticket.cron && ticket.trigger_kind !== "drive_watch") {
    return "done";
  }
  // A person's task past its due date has no next time, and is not unscheduled.
  if (isTaskOverdue(ticket, now)) return "overdue";
  if (!next) return "none";
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayMs = 24 * 60 * 60 * 1000;
  const t = next.getTime();
  if (t < startOfToday.getTime() + dayMs) return "today";
  if (t < startOfToday.getTime() + 2 * dayMs) return "tomorrow";
  if (t < startOfToday.getTime() + 7 * dayMs) return "week";
  return "later";
}

const BUCKET_ORDER: { id: BucketId; label: string }[] = [
  { id: "overdue", label: "Overdue" },
  { id: "today", label: "Today" },
  { id: "tomorrow", label: "Tomorrow" },
  { id: "week", label: "This week" },
  { id: "later", label: "Later" },
  { id: "none", label: "No schedule" },
  { id: "done", label: "Done" },
];

/** A due date in the rail: the day, whichever side of today it falls on. */
function formatDueDate(due: Date): string {
  return new Intl.DateTimeFormat(undefined, { month: "numeric", day: "numeric" }).format(due);
}

function formatRailTime(next: Date, bucket: BucketId): string {
  if (bucket === "today" || bucket === "tomorrow") {
    return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(next);
  }
  return new Intl.DateTimeFormat(undefined, { month: "numeric", day: "numeric" }).format(next);
}

export function TaskScheduleView({
  tickets,
  memberById,
  group,
  onOpen,
}: {
  tickets: TaskTicket[];
  memberById: Map<string, TaskAssigneeMember>;
  group: "time" | "assignee";
  onOpen: (ticketId: string) => void;
}) {
  const t = useT();
  const now = React.useMemo(() => new Date(), []);

  const rows = React.useMemo(() => {
    return tickets.map((ticket) => {
      const next = taskNextOccurrence(ticket, now);
      return {
        ticket,
        next,
        attention: taskNeedsAttention(ticket),
        bucket: bucketFor(ticket, next, now),
        assignee: taskPrimaryAssignee(ticket, memberById),
      };
    });
  }, [tickets, memberById, now]);

  const attention = rows.filter((row) => row.attention);
  const scheduled = rows.filter((row) => !row.attention);

  // The calendar cursor: the scale (day / week / month) and how many of that
  // unit away from today the grid sits — "Today" is simply offset zero.
  // Switching scale re-anchors on today rather than trying to keep the old
  // offset meaningful across units.
  // A phone opens on the day: seven columns there leave a chip about 40px,
  // too little for a time or a title. Week and Month stay one tap away.
  const [calendarScale, setCalendarScale] = React.useState<CalendarScale>(() =>
    typeof window !== "undefined" && window.matchMedia(PHONE_WIDTH_QUERY).matches ? "day" : "week",
  );
  const [calendarOffset, setCalendarOffset] = React.useState(0);
  const switchScale = React.useCallback((scale: CalendarScale) => {
    setCalendarScale(scale);
    setCalendarOffset(0);
  }, []);
  // Week and month days drill down: clicking a day number (or its "+N more")
  // opens the day scale anchored on that date.
  const openDay = React.useCallback(
    (date: Date) => {
      const dayMs = 24 * 60 * 60 * 1000;
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
      setCalendarScale("day");
      setCalendarOffset(Math.round((target.getTime() - startOfToday.getTime()) / dayMs));
    },
    [now],
  );

  // The visible range at the chosen scale, with every firing of every
  // scheduled ticket placed on its day. Projecting across the whole range —
  // past days included — is deliberate: this is the schedule, and a cadence
  // with its first days missing doesn't read as one.
  const calendar = React.useMemo(() => {
    const dayMs = 24 * 60 * 60 * 1000;
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dayKey = (date: Date) =>
      `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
    const todayKey = dayKey(now);

    let gridStart: Date;
    let gridEnd: Date;
    let monthIndex: number | null = null;
    if (calendarScale === "day") {
      gridStart = new Date(startOfToday.getTime() + calendarOffset * dayMs);
      gridEnd = new Date(gridStart.getTime() + dayMs);
    } else if (calendarScale === "week") {
      gridStart = new Date(
        startOfToday.getTime() - startOfToday.getDay() * dayMs + calendarOffset * 7 * dayMs,
      );
      gridEnd = new Date(gridStart.getTime() + 7 * dayMs);
    } else {
      const monthStart = new Date(now.getFullYear(), now.getMonth() + calendarOffset, 1);
      const monthEnd = new Date(now.getFullYear(), now.getMonth() + calendarOffset + 1, 1);
      monthIndex = monthStart.getMonth();
      gridStart = new Date(monthStart.getTime() - monthStart.getDay() * dayMs);
      gridEnd = new Date(monthEnd.getTime() + ((7 - monthEnd.getDay()) % 7) * dayMs);
    }

    // `due`: a person's task, shown on the day it is due. Nothing runs then,
    // so one that is past and still open is late, not history.
    type CalendarEntry = {
      row: ScheduleRow;
      at: Date;
      isNext: boolean;
      isPast: boolean;
      due: boolean;
      overdue: boolean;
    };
    const days: {
      key: string;
      date: Date;
      inRange: boolean;
      isToday: boolean;
      entries: CalendarEntry[];
    }[] = [];
    for (let at = gridStart.getTime(); at < gridEnd.getTime(); at += dayMs) {
      const date = new Date(at);
      days.push({
        key: dayKey(date),
        date,
        inRange: monthIndex === null || date.getMonth() === monthIndex,
        isToday: dayKey(date) === todayKey,
        entries: [],
      });
    }
    const byKey = new Map(days.map((day) => [day.key, day]));

    const gridTicketIds = new Set<string>();
    for (const row of scheduled) {
      occurrencesWithin(row.ticket, new Date(gridStart.getTime() - 1), gridEnd).forEach((at) => {
        const day = byKey.get(dayKey(at));
        if (!day) return;
        const due = !isAgentTicket(row.ticket);
        day.entries.push({
          row,
          at,
          isNext: false,
          isPast: at.getTime() < now.getTime(),
          due,
          overdue: due && isTaskOverdue(row.ticket, now),
        });
        gridTicketIds.add(row.ticket.id);
      });
    }
    for (const day of days) day.entries.sort((a, b) => a.at.getTime() - b.at.getTime());
    // The highlight belongs to each ticket's first occurrence that hasn't
    // happened yet — NOT the first one on the grid, which in the current
    // week or month is usually a day already behind us.
    const nextByTicket = new Map<string, CalendarEntry>();
    for (const day of days) {
      for (const entry of day.entries) {
        if (entry.isPast) continue;
        const seen = nextByTicket.get(entry.row.ticket.id);
        if (!seen || entry.at.getTime() < seen.at.getTime()) {
          nextByTicket.set(entry.row.ticket.id, entry);
        }
      }
    }
    for (const entry of nextByTicket.values()) entry.isNext = true;

    const weeks: (typeof days)[] = [];
    for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
    return {
      gridStart,
      gridEndInclusive: new Date(gridEnd.getTime() - 1),
      days,
      weeks,
      gridTicketIds,
    };
  }, [scheduled, now, calendarScale, calendarOffset]);

  const dayLabels = React.useMemo(
    () => ({
      day: new Intl.DateTimeFormat(undefined, {
        month: "long",
        day: "numeric",
        weekday: "short",
      }),
      range: new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }),
      month: new Intl.DateTimeFormat(undefined, { year: "numeric", month: "long" }),
      weekday: new Intl.DateTimeFormat(undefined, { weekday: "short" }),
      time: new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }),
    }),
    [],
  );

  const byNext = (a: (typeof rows)[number], b: (typeof rows)[number]) => {
    if (a.next && b.next) return a.next.getTime() - b.next.getTime();
    if (a.next) return -1;
    if (b.next) return 1;
    return (b.ticket.updated_at ?? "").localeCompare(a.ticket.updated_at ?? "");
  };

  if (rows.length === 0) {
    return (
      <div className="flex min-h-[240px] flex-1 items-center justify-center text-sm text-muted-foreground">
        {t("No tasks yet.")}
      </div>
    );
  }

  return (
    // Two scroll models. Time mode: the pane never scrolls — the calendar
    // header stays pinned, the grid takes exactly the remaining height, and a
    // too-tall month scrolls INSIDE the grid body. Assignee mode: a plain
    // scrolling column (native overflow, not ScrollArea — percentage
    // min-heights don't resolve through its display:table viewport).
    <div
      className={cn(
        "min-h-0 flex-1",
        group === "time" ? "flex flex-col overflow-hidden" : "overflow-auto",
      )}
    >
      <div
        className={cn(
          TASK_PAGE_COLUMN,
          "flex flex-col",
          group === "time" ? "min-h-0 flex-1 gap-4" : "min-h-full gap-6 pb-8",
        )}
      >
        {attention.length > 0 ? (
          <section className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-1.5">
            <div className="flex items-center gap-1.5 px-2.5 pb-1.5 pt-2 text-[11px] font-semibold uppercase tracking-wide text-rose-600 dark:text-rose-400">
              <TriangleAlert className="size-3.5" />
              {t("Needs attention")}
            </div>
            <div className="space-y-1.5">
              {attention.sort(byNext).map((row) => (
                <ScheduleCard key={row.ticket.id} row={row} memberById={memberById} onOpen={onOpen} />
              ))}
            </div>
          </section>
        ) : null}

        {group === "time" ? (
          <section className="flex min-h-[280px] min-w-0 flex-1 flex-col">
            <div className="mb-2 flex items-center gap-2">
              <h2 className="text-sm font-semibold tabular-nums">
                {calendarScale === "day"
                  ? dayLabels.day.format(calendar.gridStart)
                  : calendarScale === "week"
                    ? dayLabels.range.formatRange(calendar.gridStart, calendar.gridEndInclusive)
                    : dayLabels.month.format(calendar.days.find((day) => day.inRange)?.date ?? calendar.gridStart)}
              </h2>
              <div className="ml-auto flex items-center gap-2">
                <div className="inline-flex h-7 overflow-hidden rounded-md border bg-background">
                  {(["day", "week", "month"] as const).map((scale, index) => (
                    <button
                      key={scale}
                      type="button"
                      aria-pressed={calendarScale === scale}
                      onClick={() => switchScale(scale)}
                      className={cn(
                        "inline-flex items-center px-2.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40",
                        index > 0 && "border-l",
                        calendarScale === scale
                          ? "bg-muted text-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {scale === "day" ? t("Day") : scale === "week" ? t("Week") : t("Month")}
                    </button>
                  ))}
                </div>
                {calendarOffset !== 0 ? (
                  <button
                    type="button"
                    onClick={() => setCalendarOffset(0)}
                    className="rounded-md border px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                  >
                    {t("Today")}
                  </button>
                ) : null}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label={
                      calendarScale === "day"
                        ? t("Previous day")
                        : calendarScale === "week"
                          ? t("Previous week")
                          : t("Previous month")
                    }
                    onClick={() => setCalendarOffset((prev) => prev - 1)}
                    className="inline-flex size-7 items-center justify-center rounded-md border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                  >
                    <ChevronLeft className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={
                      calendarScale === "day"
                        ? t("Next day")
                        : calendarScale === "week"
                          ? t("Next week")
                          : t("Next month")
                    }
                    onClick={() => setCalendarOffset((prev) => prev + 1)}
                    className="inline-flex size-7 items-center justify-center rounded-md border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                  >
                    <ChevronRight className="size-3.5" />
                  </button>
                </div>
              </div>
            </div>
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-background">
              <div
                className={cn(
                  "grid border-b bg-muted/30",
                  calendarScale === "day" ? "grid-cols-1" : "grid-cols-7",
                )}
              >
                {(calendarScale === "month" ? calendar.weeks[0] ?? [] : calendar.days).map(
                  (day) =>
                    calendarScale === "week" ? (
                      <button
                        key={day.key}
                        type="button"
                        aria-label={dayLabels.day.format(day.date)}
                        onClick={() => openDay(day.date)}
                        className="flex min-w-0 items-center justify-center gap-1.5 px-1 py-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40"
                      >
                        <span>{dayLabels.weekday.format(day.date)}</span>
                        <span
                          className={cn(
                            "inline-flex size-5 items-center justify-center rounded-full tabular-nums",
                            day.isToday && "bg-foreground font-semibold text-background",
                          )}
                        >
                          {day.date.getDate()}
                        </span>
                      </button>
                    ) : (
                      <div
                        key={day.key}
                        className="flex min-w-0 items-center justify-center gap-1.5 px-1 py-2 text-[11px] font-medium text-muted-foreground"
                      >
                        <span>{dayLabels.weekday.format(day.date)}</span>
                        {calendarScale === "day" ? (
                          <span
                            className={cn(
                              "inline-flex size-5 items-center justify-center rounded-full tabular-nums",
                              day.isToday && "bg-foreground font-semibold text-background",
                            )}
                          >
                            {day.date.getDate()}
                          </span>
                        ) : null}
                      </div>
                    ),
                )}
              </div>
              <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                {calendar.weeks.map((week, weekIndex) => (
                  <div
                    key={week[0]?.key ?? weekIndex}
                    className={cn(
                      "grid flex-1",
                      calendarScale === "day" ? "grid-cols-1" : "grid-cols-7",
                      weekIndex > 0 && "border-t",
                    )}
                  >
                    {week.map((day, dayIndex) => {
                      const shown = day.entries.slice(0, CHIP_CAP[calendarScale]);
                      const hidden = day.entries.length - shown.length;
                      return (
                        <div
                          key={day.key}
                          className={cn(
                            "min-w-0 space-y-1 overflow-hidden p-1.5",
                            calendarScale === "month" ? "min-h-[96px]" : "min-h-[120px]",
                            dayIndex > 0 && "border-l",
                            day.isToday && "bg-sidebar-primary/[0.04]",
                            !day.inRange && "bg-muted/20",
                          )}
                        >
                          {calendarScale === "month" ? (
                            <div className="flex justify-end">
                              <button
                                type="button"
                                aria-label={dayLabels.day.format(day.date)}
                                onClick={() => openDay(day.date)}
                                className={cn(
                                  "inline-flex size-5 items-center justify-center rounded-full text-[11px] tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
                                  day.isToday
                                    ? "bg-foreground font-semibold text-background"
                                    : day.inRange
                                      ? "text-muted-foreground hover:bg-muted"
                                      : "text-muted-foreground/40 hover:bg-muted",
                                )}
                              >
                                {day.date.getDate()}
                              </button>
                            </div>
                          ) : null}
                          {shown.map((entry) => {
                            const time = dayLabels.time.format(entry.at);
                            // A person's task says it is due; an agent's says when it runs.
                            const when = !entry.due
                              ? time
                              : entry.overdue
                                ? t("Overdue: {time}", { time })
                                : t("Due {time}", { time });
                            const faded = entry.isPast && !entry.overdue;
                            return (
                              <button
                                key={`${entry.row.ticket.id}-${entry.at.getTime()}`}
                                type="button"
                                onClick={() => onOpen(entry.row.ticket.id)}
                                title={`${entry.row.ticket.title} — ${[entry.row.assignee.kind === "none" ? null : entry.row.assignee.name, when].filter(Boolean).join(" · ")}`}
                                className={cn(
                                  "w-full min-w-0 rounded-md border-l-2 px-1.5 py-1.5 text-left text-[11px] leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
                                  calendarScale === "month" && "flex items-baseline gap-1",
                                  entry.overdue
                                    ? "border-destructive bg-destructive/10 text-destructive hover:bg-destructive/15"
                                    : entry.isNext
                                      ? "border-sidebar-primary bg-sidebar-primary/10 text-foreground hover:bg-sidebar-primary/20"
                                      : faded
                                        ? "border-transparent bg-muted/30 text-muted-foreground/50 hover:bg-muted/50 hover:text-muted-foreground"
                                        : "border-muted-foreground/20 bg-muted/60 text-muted-foreground hover:bg-muted",
                                )}
                              >
                                {calendarScale === "month" ? (
                                  <span className="shrink-0 font-semibold tabular-nums">{time}</span>
                                ) : (
                                  // Whose it is, beside the time: the same picture the
                                  // Tasks tab shows for the task.
                                  <span className="flex min-w-0 items-center gap-1">
                                    <span className="min-w-0 flex-1 truncate font-semibold tabular-nums">{when}</span>
                                    <AssigneeGlyph
                                      assignee={entry.row.assignee}
                                      memberById={memberById}
                                      // In a narrow week column the time needs the room.
                                      className={cn(
                                        "size-4!",
                                        calendarScale === "week" && "@max-3xl/tasks:hidden",
                                        faded && "opacity-50",
                                      )}
                                    />
                                  </span>
                                )}
                                <span
                                  className={cn(
                                    calendarScale === "month"
                                      ? "min-w-0 flex-1 truncate"
                                      : "mt-0.5 block line-clamp-2 break-words",
                                    entry.due && entry.row.ticket.status === "done" && "line-through",
                                  )}
                                >
                                  {entry.row.ticket.title}
                                </span>
                              </button>
                            );
                          })}
                          {hidden > 0 ? (
                            <button
                              type="button"
                              onClick={() => openDay(day.date)}
                              className="block w-full rounded-md px-1.5 py-0.5 text-left text-[10px] text-muted-foreground/70 transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                            >
                              {t("+{count} more", { count: hidden })}
                            </button>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          </section>
        ) : null}

        {group === "time" ? (
          // The pane itself never scrolls in time mode, so the leftovers get
          // a bounded scroll region of their own below the calendar.
          <div className="max-h-[40dvh] shrink-0 space-y-6 overflow-y-auto empty:hidden">
            {BUCKET_ORDER.map(({ id, label }) => {
              // The calendar above owns everything visible on its grid; these
              // are the leftovers — scheduled outside the shown range,
              // unscheduled, or finished.
              const bucketRows = scheduled
                .filter((row) => row.bucket === id && !calendar.gridTicketIds.has(row.ticket.id))
                .sort(byNext);
              if (bucketRows.length === 0) return null;
              return (
                <section key={id}>
                  <div className="mb-2 flex items-baseline gap-2">
                    <h2
                      className={cn(
                        "text-[13px] font-semibold",
                        id === "done" && "text-muted-foreground",
                        id === "overdue" && "text-destructive",
                      )}
                    >
                      {t(label)}
                    </h2>
                    <span className="text-[11px] tabular-nums text-muted-foreground/70">
                      {bucketRows.length}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {bucketRows.map((row) => (
                      <ScheduleCard key={row.ticket.id} row={row} memberById={memberById} onOpen={onOpen} muted={id === "done"} />
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        ) : (
          // One lane per agent or person. Side by side once there is room,
          // so a card is never stretched across the whole column.
          <div className="grid items-start gap-x-6 gap-y-6 @4xl/tasks:grid-cols-2">
            {groupByAssignee(scheduled).map((lane) => (
              <section key={lane.key} className="min-w-0">
                <div className="mb-2 flex items-center gap-2">
                  <AssigneeGlyph assignee={lane.assignee} memberById={memberById} className="size-6" />
                  <h2 className="min-w-0 truncate text-[13px] font-semibold">
                    {lane.assignee.kind === "none" ? t("Unassigned") : lane.assignee.name}
                  </h2>
                  <span className="text-[11px] tabular-nums text-muted-foreground/70">
                    {lane.rows.length}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {lane.rows.sort(byNext).map((row) => (
                    <ScheduleCard key={row.ticket.id} row={row} memberById={memberById} onOpen={onOpen} hideAssignee />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

type ScheduleRow = {
  ticket: TaskTicket;
  next: Date | null;
  attention: boolean;
  bucket: BucketId;
  assignee: PrimaryAssignee;
};

function groupByAssignee(rows: ScheduleRow[]) {
  const lanes = new Map<string, { key: string; assignee: PrimaryAssignee; rows: ScheduleRow[] }>();
  for (const row of rows) {
    const key =
      row.assignee.kind === "none" ? "none" : `${row.assignee.kind}:${row.assignee.id}`;
    const lane = lanes.get(key) ?? { key, assignee: row.assignee, rows: [] };
    lane.rows.push(row);
    lanes.set(key, lane);
  }
  // Busiest lanes first; unassigned sinks to the bottom.
  return [...lanes.values()].sort((a, b) => {
    if (a.assignee.kind === "none") return 1;
    if (b.assignee.kind === "none") return -1;
    return b.rows.length - a.rows.length;
  });
}

/** Whose task it is, as their picture: the agent's mark, or the person's photo. */
function AssigneeGlyph({
  assignee,
  memberById,
  className,
}: {
  assignee: PrimaryAssignee;
  memberById: Map<string, TaskAssigneeMember>;
  className?: string;
}) {
  const size = className ?? "size-6";
  if (assignee.kind === "agent") {
    return (
      <span aria-hidden="true" className={cn("inline-flex shrink-0 items-center justify-center overflow-hidden rounded-md", size)}>
        <AgentAvatar slug={assignee.slug} name={assignee.name} px={24} tight className="size-full!" />
      </span>
    );
  }
  if (assignee.kind === "user") {
    return (
      <TaskMemberAvatar
        member={resolveTaskMember(assignee.id, memberById)}
        label={assignee.name}
        className={cn("shrink-0", size)}
      />
    );
  }
  return (
    <span aria-hidden="true" className={cn("inline-flex shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground", size)}>
      <CircleDashed className="size-3.5" />
    </span>
  );
}

function ScheduleCard({
  row,
  memberById,
  onOpen,
  hideAssignee,
  muted,
  railTime,
  hideState,
}: {
  row: ScheduleRow;
  memberById: Map<string, TaskAssigneeMember>;
  onOpen: (ticketId: string) => void;
  hideAssignee?: boolean;
  muted?: boolean;
  /** Agenda rows render one occurrence, so the rail shows that time. */
  railTime?: string;
  /** Run status and comment counts describe the ticket now — they belong on
   *  its next occurrence only, not on every future repeat of it. */
  hideState?: boolean;
}) {
  const t = useT();
  const { ticket, next, bucket } = row;
  // In words and on the reader's clock ("Every day at 23:00 JST"), never the
  // cron expression itself.
  const cadence = ticket.cron ? humanizeCron(ticket.cron, t, { localTime: true }) : null;
  // A person's task has a due date where an agent's has a run time: the rail
  // shows it past or not, and says so when it is late.
  const personTask = !isAgentTicket(ticket);
  const due = personTask ? taskDue(ticket) : null;
  const overdue = personTask && isTaskOverdue(ticket, new Date());
  // A date still ahead reads as an agent's next run does (the time, today and
  // tomorrow); one behind us is only a day. A bare time means today: a lane
  // has no "Tomorrow" heading over the card, so tomorrow shows its date there.
  const railBucket = hideAssignee && bucket === "tomorrow" ? "week" : bucket;
  const railTop = railTime ?? (next ? formatRailTime(next, railBucket) : due ? formatDueDate(due) : "—");
  const railBottom = personTask
    ? t(overdue ? "Overdue" : due ? "Due" : "No due date")
    : ticket.trigger_kind === "drive_watch"
      ? t("Drive watch")
      : t(cadence ? "Repeats" : "One-shot");
  // "Scheduled" would repeat what the rail says: the badge is for a run that
  // is going on, or how the last one ended.
  const runStatus = ticket.run_status && ticket.run_status !== "pending" ? ticket.run_status : null;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(ticket.id)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen(ticket.id);
        }
      }}
      className={cn(
        "grid w-full cursor-pointer grid-cols-[76px_1fr] overflow-hidden rounded-xl border bg-background text-left shadow-sm transition-colors hover:border-sidebar-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        muted && "opacity-70",
      )}
    >
      <div
        className={cn(
          "flex flex-col items-center justify-center gap-0.5 border-r border-dashed bg-muted/30 px-1.5 py-2.5",
          overdue && "bg-destructive/5 text-destructive",
        )}
      >
        <span className="whitespace-nowrap text-[13px] font-semibold tabular-nums">{railTop}</span>
        <span
          className={cn(
            "max-w-full truncate text-center text-[10px] leading-tight",
            overdue ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {railBottom}
        </span>
      </div>
      <div className="flex min-w-0 flex-col justify-center gap-1.5 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          {!hideAssignee ? (
            <>
              <AssigneeGlyph assignee={row.assignee} memberById={memberById} />
              <span className="max-w-[160px] truncate text-xs font-semibold text-muted-foreground">
                {row.assignee.kind === "none" ? t("Unassigned") : row.assignee.name}
              </span>
            </>
          ) : null}
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-[13px] font-medium",
              personTask && ticket.status === "done" && "text-muted-foreground line-through",
            )}
          >
            {ticket.title}
          </span>
        </div>
        <div
          className={cn(
            "flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground empty:hidden",
            hideState && "hidden",
          )}
        >
          {cadence ? (
            <span className="inline-flex min-w-0 items-center gap-1 rounded-full bg-muted px-2 py-1">
              <Repeat className="size-3 shrink-0" />
              <span className="truncate">{cadence}</span>
            </span>
          ) : null}
          {runStatus ? <TaskRunStatusBadge status={runStatus} /> : null}
          {row.attention && ticket.last_run_error ? (
            <span className="max-w-[360px] truncate">{ticket.last_run_error}</span>
          ) : null}
          {ticket.comment_count > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-1">
              <MessageSquareText className="size-3" />
              {ticket.comment_count}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
