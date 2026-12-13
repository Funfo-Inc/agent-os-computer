import type { TaskTicket } from "@/components/shell/types";

/**
 * The Tasks tab's three groups (docs/tasks.md#tasks-for-people-task_assign-runtime-0384):
 * tasks for the person, tasks they gave someone else and are waiting on, and
 * agents' tasks. Pure, so the sidebar and its tests share one rule.
 */
export type TaskGroupId = "for_me" | "waiting" | "agents";

export const TASK_GROUP_ORDER: readonly TaskGroupId[] = ["for_me", "waiting", "agents"];

/** Whether an agent runs this task (its schedule), rather than a person doing it. */
export function isAgentTicket(ticket: TaskTicket): boolean {
  return (
    ticket.assignee_type === "agent" ||
    (ticket.assignees ?? []).some((entry) => entry.assignee_type === "agent")
  );
}

/** Every person on a task, primary first, without repeats. */
export function ticketPeople(ticket: TaskTicket): string[] {
  const ids = [
    ticket.assignee_user_id,
    ...(ticket.assignees ?? [])
      .filter((entry) => entry.assignee_type === "user")
      .map((entry) => entry.user_id),
  ];
  return [...new Set(ids.filter((id): id is string => Boolean(id)))];
}

/**
 * Which group a task sits in for `me`. A person's task the caller is on is
 * theirs to do; one they are not on they can only see because they asked for
 * it, so it waits on others. Until the caller is known, every person's task
 * reads as theirs.
 */
export function taskGroup(ticket: TaskTicket, me: string | null): TaskGroupId {
  if (isAgentTicket(ticket)) return "agents";
  if (!me) return "for_me";
  return ticketPeople(ticket).includes(me) ? "for_me" : "waiting";
}

/** A person's task is due at its `start_at`: nothing runs it, so the field is free. */
export function taskDue(ticket: TaskTicket): Date | null {
  if (isAgentTicket(ticket) || !ticket.start_at) return null;
  const due = new Date(ticket.start_at);
  return Number.isNaN(due.getTime()) ? null : due;
}

export function isTaskOverdue(ticket: TaskTicket, now: Date): boolean {
  const due = taskDue(ticket);
  return Boolean(due && ticket.status !== "done" && due.getTime() < now.getTime());
}

/** People's tasks: soonest due first (so overdue leads), then the undated by recency. */
export function compareTasksByDue(a: TaskTicket, b: TaskTicket): number {
  const dueA = taskDue(a);
  const dueB = taskDue(b);
  if (dueA && dueB) return dueA.getTime() - dueB.getTime();
  if (dueA) return -1;
  if (dueB) return 1;
  return (b.updated_at ?? "").localeCompare(a.updated_at ?? "");
}
