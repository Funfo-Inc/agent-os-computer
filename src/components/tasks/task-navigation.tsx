"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, User } from "lucide-react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { useFeedLocation } from "@/components/feed/feed-location";
import { TasksIcon } from "@/components/icons/emblems";
import { parseShellPath, tasksCanonicalPath, updateShellUrl } from "@/components/shell/navigation";
import type { TaskAssigneeMember, TaskTicket } from "@/components/shell/types";
import { memberShortName } from "@/components/tasks/assignees";
import { formatTaskDate } from "@/components/tasks/task-formatters";
import {
  TASK_GROUP_ORDER,
  compareTasksByDue,
  isTaskOverdue,
  taskDue,
  taskGroup,
  ticketPeople,
  type TaskGroupId,
} from "@/components/tasks/task-groups";
import { useTaskOptions } from "@/components/tasks/task-hooks";
import { TaskMemberAvatar, resolveTaskMember } from "@/components/tasks/task-members";
import { compareTasksByUrgency, taskNextOccurrence, taskPrimaryAssignee } from "@/components/tasks/task-schedule-view";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { tasksKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";
import { cn } from "@/lib/utils";

const GROUP_LABEL: Record<TaskGroupId, string> = {
  for_me: "For me",
  waiting: "Waiting on others",
  agents: "Agents' tasks",
};

/**
 * Agent HQ's Tasks tab (docs/tasks.md): every task the person created or is
 * assigned to, in three groups — tasks for them, tasks they gave someone
 * else, and agents' tasks. People's tasks go by due date (overdue first);
 * agents' tasks by what needs a look — a failed run first, then the soonest
 * next run. Finished tasks wait under "Done". Shares its cache with the full
 * task list (`/hq/tasks`).
 */
export function TaskNavigation({ searchQuery = "", enabled = true, onNavigate }: {
  searchQuery?: string;
  enabled?: boolean;
  onNavigate?: () => void;
}) {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const fetchJson = useWorkspaceJsonFetcher();
  const { pathname } = useFeedLocation();
  const route = parseShellPath(pathname, workspaceSlug);
  const onTasks = route.moduleId === "chat" && route.itemLabel === "agent-tasks";
  const selectedId = onTasks ? route.taskTicketId : null;
  const listPath = tasksCanonicalPath(workspaceSlug);

  const query = useQuery({
    queryKey: tasksKeys.list(workspaceSlug),
    enabled,
    queryFn: ({ signal }) => fetchJson<{ tickets?: TaskTicket[] }>("/api/tasks", { signal }),
    refetchInterval: enabled ? 30_000 : false,
  });
  const options = useTaskOptions();
  const me = options.callerUserId;
  const memberById = React.useMemo(
    () => new Map<string, TaskAssigneeMember>(options.members.map((member) => [member.userId, member])),
    [options.members],
  );
  const [showDone, setShowDone] = React.useState(false);

  const search = searchQuery.trim().toLowerCase();
  const { groups, openCount, done } = React.useMemo(() => {
    const now = new Date();
    const matching = (query.data?.tickets ?? []).filter((ticket) =>
      !search ||
      ticket.title.toLowerCase().includes(search) ||
      (ticket.description ?? "").toLowerCase().includes(search),
    );
    const isDone = (ticket: TaskTicket) => ticket.status === "done" && !taskNextOccurrence(ticket, now);
    const open = matching.filter((ticket) => !isDone(ticket));
    const grouped: Record<TaskGroupId, TaskTicket[]> = { for_me: [], waiting: [], agents: [] };
    for (const ticket of open) grouped[taskGroup(ticket, me)].push(ticket);
    grouped.for_me.sort(compareTasksByDue);
    grouped.waiting.sort(compareTasksByDue);
    grouped.agents.sort((a, b) => compareTasksByUrgency(a, b, now));
    return {
      groups: grouped,
      openCount: open.length,
      done: matching.filter(isDone).sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? "")),
    };
  }, [me, query.data?.tickets, search]);
  // With only agents' tasks the list reads as it always has: the headings
  // appear once a task for a person is in it.
  const showHeadings = groups.for_me.length + groups.waiting.length > 0;

  function navigate(event: React.MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    updateShellUrl(event.currentTarget.getAttribute("href")!);
    onNavigate?.();
  }

  function memberName(userId: string): string {
    const member = memberById.get(userId);
    return member ? memberShortName(member) : t("Someone");
  }

  /**
   * A person's task: who it is from (For me) or who it waits on, and when it
   * is due. The picture is that other person; your own to-do shows none.
   */
  function personLine(ticket: TaskTicket, group: TaskGroupId) {
    const now = new Date();
    const due = taskDue(ticket);
    const overdue = isTaskOverdue(ticket, now);
    const other =
      group === "waiting"
        ? ticketPeople(ticket).find((id) => id !== me) ?? null
        : ticket.created_by && ticket.created_by !== me
          ? ticket.created_by
          : null;
    const who =
      group === "waiting"
        ? ticketPeople(ticket).filter((id) => id !== me).map(memberName).join(", ") || null
        : other
          ? t("From {name}", { name: memberName(other) })
          : null;
    const state =
      ticket.status === "done"
        ? t("Done")
        : overdue && due
          ? t("Overdue: {time}", { time: formatTaskDate(due.toISOString()) })
          : due
            ? t("Due {time}", { time: formatTaskDate(due.toISOString()) })
            : null;
    return { other, who, state, alert: overdue };
  }

  function row(ticket: TaskTicket) {
    const group = taskGroup(ticket, me);
    const assignee = taskPrimaryAssignee(ticket, memberById);
    let who: string | null;
    let state: string | null;
    let alert: boolean;
    let otherPerson: string | null = null;
    if (group === "agents") {
      const next = taskNextOccurrence(ticket, new Date());
      alert = ticket.run_status === "failed";
      state =
        ticket.run_status === "running"
          ? t("Running…")
          : alert
            ? t("Last run failed")
            : next
              ? t("Next: {time}", { time: formatTaskDate(next.toISOString()) })
              : ticket.status === "done"
                ? t("Done")
                : null;
      who = assignee.kind === "none" ? null : assignee.name;
    } else {
      const line = personLine(ticket, group);
      ({ who, state, alert } = line);
      otherPerson = line.other;
    }
    const detail = [who, state].filter(Boolean).join(" · ");
    const selected = ticket.id === selectedId;
    const agentSlug = ticket.assignee_agent?.slug ?? null;
    const otherMember = otherPerson ? resolveTaskMember(otherPerson, memberById) : null;
    return (
      <a
        key={ticket.id}
        href={`${listPath}/${encodeURIComponent(ticket.id)}`}
        aria-current={selected ? "page" : undefined}
        title={detail ? `${ticket.title} — ${detail}` : ticket.title}
        onClick={navigate}
        className={cn(
          "flex min-w-0 items-center gap-2.5 rounded-lg px-2 py-2.5 text-left transition-colors hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-ring",
          selected && "bg-sidebar-accent text-sidebar-accent-foreground",
        )}
      >
        <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border/60 bg-background/70">
          {group === "agents" && assignee.kind === "agent" ? (
            <AgentAvatar slug={agentSlug} name={assignee.name} px={24} className="size-6!" />
          ) : otherPerson ? (
            <TaskMemberAvatar member={otherMember} label={memberName(otherPerson)} className="size-6" />
          ) : (
            <User className="size-4 text-muted-foreground" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium leading-5">{ticket.title || t("Task")}</div>
          {detail && (
            <div className={cn("mt-0.5 truncate text-xs leading-4 text-muted-foreground", alert && "text-destructive")}>
              {detail}
            </div>
          )}
        </div>
      </a>
    );
  }

  return (
    <nav aria-label={t("Tasks")} aria-busy={query.isLoading} className="min-w-0 space-y-1">
      {!search && (
        <a
          href={listPath}
          aria-current={onTasks && !selectedId ? "page" : undefined}
          onClick={navigate}
          className={cn(
            "flex min-w-0 items-center gap-2.5 rounded-lg px-2 py-2 text-sm transition-colors hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-ring",
            onTasks && !selectedId && "bg-sidebar-accent text-sidebar-accent-foreground",
          )}
        >
          <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-background/70">
            <TasksIcon className="size-4 text-muted-foreground" />
          </span>
          <span className="min-w-0 flex-1 truncate font-medium">{t("All tasks")}</span>
          <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        </a>
      )}
      {query.isLoading && (
        <div role="status" aria-label={t("Loading…")} className="space-y-1">
          {["w-24", "w-16", "w-28"].map((width) => (
            <div key={width} aria-hidden="true" className="flex items-center gap-2.5 px-2 py-2.5">
              <Skeleton className="size-8 shrink-0 rounded-lg" />
              <div className="min-w-0 flex-1 space-y-2">
                <Skeleton className={cn("h-4 max-w-full", width)} />
                <Skeleton className="h-3 w-32 max-w-full" />
              </div>
            </div>
          ))}
        </div>
      )}
      {query.isError && (
        <div role="alert" className="space-y-2 px-2 py-3 text-xs">
          <p>{t("Couldn't load tasks.")}</p>
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>{t("Retry")}</Button>
        </div>
      )}
      {query.isSuccess && openCount === 0 && done.length === 0 && (
        <p role="status" className="px-2 py-3 text-xs leading-relaxed text-muted-foreground">
          {t(search ? "No matching tasks." : "No tasks yet.")}
        </p>
      )}
      {TASK_GROUP_ORDER.map((group) =>
        groups[group].length === 0 ? null : showHeadings ? (
          <section key={group} aria-label={t(GROUP_LABEL[group])} className="space-y-1">
            <h3 className="px-2 pt-3 pb-1 text-xs font-medium text-muted-foreground">
              {t(GROUP_LABEL[group])}
            </h3>
            {groups[group].map(row)}
          </section>
        ) : (
          <React.Fragment key={group}>{groups[group].map(row)}</React.Fragment>
        ),
      )}
      {done.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={showDone || Boolean(search)}
            onClick={() => setShowDone((value) => !value)}
            className="flex w-full items-center gap-1 rounded-md px-2 pt-3 pb-1 text-left text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ChevronRight aria-hidden="true" className={cn("size-3.5 transition-transform", (showDone || search) && "rotate-90")} />
            {t("Done ({count})", { count: done.length })}
          </button>
          {(showDone || search) && done.map(row)}
        </>
      )}
    </nav>
  );
}
