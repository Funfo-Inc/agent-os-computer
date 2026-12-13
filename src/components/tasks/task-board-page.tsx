"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, AtSign, CalendarClock, CalendarDays, Check, ChevronDown, Clock, ExternalLink, FolderTree, ListTodo, Loader2, MoreHorizontal, PanelRight, Pause, Pencil, Play, Plus, RefreshCw, Trash2, Users } from "lucide-react";
import * as React from "react";

import { useChatConversations } from "@/components/chat/context";
import { DiscussionPanelLayout } from "@/components/projects/discussion-panel-layout";
import { projectCreationAgent } from "@/components/projects/project-creation-agent";
import { useProjectManagerDock } from "@/components/projects/use-project-manager-dock";
import { buildModuleUrl, tasksCanonicalPath, updateShellUrl, urlWithParams } from "@/components/shell/navigation";
import type { TaskAgentOption, TaskAssigneeMember, TaskCreatePayload, TaskStatus, TaskTicket, TaskTriggerKind } from "@/components/shell/types";
import { memberShortName, parseTaskAssigneePayload, primaryAgentId, taskAssigneeSelectionFromTicket, taskAssigneesPayload } from "@/components/tasks/assignees";
import { TaskPriorityDot, TaskRunStatusBadge } from "@/components/tasks/task-badges";
import { TASK_COLUMNS, TASK_CRON_PRESETS, TASK_PAGE_COLUMN, TASK_PRIORITIES } from "@/components/tasks/task-constants";
import { CronBuilderDialog, humanizeCron } from "@/components/tasks/cron-builder";
import { TaskCreateDialog } from "@/components/tasks/task-create-dialog";
import { formatTaskDate, priorityLabel, toDateTimeLocal } from "@/components/tasks/task-formatters";
import { isTaskOverdue } from "@/components/tasks/task-groups";
import { useFolderTree, useTaskOptions } from "@/components/tasks/task-hooks";
import { TaskFeedMarkdown } from "@/components/tasks/task-activity-feed";
import { TaskListView } from "@/components/tasks/task-list";
import { TaskScheduleView } from "@/components/tasks/task-schedule-view";
import { TicketConversation } from "@/components/tasks/ticket-conversation";
import { useTaskDetail } from "@/components/tasks/use-task-detail";
import { TaskPeopleCard } from "@/components/tasks/task-people";
import { Badge } from "@/components/ui/badge";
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
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { tasksKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

/** Every task the person created or is assigned to, at /hq/tasks: by time
 * (the schedule) or as a list. One kind of task: an agent's own Tasks tab in
 * its chat shows the same rows, narrowed to that agent (docs/tasks.md). */
export function TaskBoardPage() {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const fetchJson = useWorkspaceJsonFetcher();
  const queryClient = useQueryClient();
  const workspaceSlug = useWorkspaceSlug();
  const canonicalPath = tasksCanonicalPath(workspaceSlug);
  const pathname = usePathname() ?? canonicalPath;
  const searchParams = useSearchParams();
  const { conversations, runtimeAgents, runtimeAgentsLoading } = useChatConversations();
  const runtimeConversations = React.useMemo(
    () =>
      conversations.filter(
        (conversation) =>
          conversation.runtimeAgentSlug &&
          conversation.id === `cv_agent_${conversation.runtimeAgentSlug}`,
      ),
    [conversations],
  );
  const taskOptions = useTaskOptions();
  const memberById = React.useMemo(() => {
    const map = new Map<string, TaskAssigneeMember>();
    for (const member of taskOptions.members) map.set(member.userId, member);
    return map;
  }, [taskOptions.members]);
  const [createOpen, setCreateOpen] = React.useState(false);
  const viewParam = searchParams?.get("view") ?? null;
  // Schedule is the default: tasks here are mostly recurring agent routines,
  // so "when does it fire next / how did the last run go" beats a
  // hand-maintained workflow status as the landing view. The board view is
  // gone — its assignee lanes said the same thing as the schedule's assignee
  // grouping — so a legacy ?view=board lands there.
  const view: "list" | "schedule" = viewParam === "list" ? "list" : "schedule";
  const scheduleGroup: "time" | "assignee" =
    searchParams?.get("group") === "assignee" || viewParam === "board" ? "assignee" : "time";

  const detailQueryFor = React.useCallback(() => `?view=${view}`, [view]);
  const openTicket = React.useCallback(
    (ticketId: string) => {
      updateShellUrl(`${canonicalPath}/${encodeURIComponent(ticketId)}${detailQueryFor()}`);
    },
    [canonicalPath, detailQueryFor],
  );

  React.useEffect(() => {
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    if (viewParam === "board") {
      params.set("view", "schedule");
      params.set("group", "assignee");
    } else if (viewParam !== "list" && viewParam !== "schedule") {
      params.set("view", "schedule");
    }
    // `?project=` filtered the board by Project until tasks stopped belonging
    // to one; an old link drops it.
    params.delete("project");
    params.delete("thread");
    const nextUrl = urlWithParams(canonicalPath, params);
    const currentUrl = urlWithParams(pathname, new URLSearchParams(searchParams?.toString() ?? ""));
    if (nextUrl !== currentUrl) {
      updateShellUrl(nextUrl, "replace");
    }
  }, [canonicalPath, pathname, searchParams, viewParam]);

  // One switch, three ways to read the same tasks. The address keeps the two
  // parameters it always had (`view`, `group`), so old links still land.
  const mode: TaskPageMode = view === "list" ? "list" : scheduleGroup === "assignee" ? "assignee" : "calendar";
  const setMode = React.useCallback(
    (next: TaskPageMode) => {
      const params = new URLSearchParams(searchParams?.toString() ?? "");
      params.set("view", next === "list" ? "list" : "schedule");
      if (next === "assignee") params.set("group", "assignee");
      else params.delete("group");
      params.delete("thread");
      updateShellUrl(urlWithParams(canonicalPath, params));
    },
    [canonicalPath, searchParams],
  );

  const tasksQuery = useQuery({
    queryKey: tasksKeys.list(workspaceSlug),
    queryFn: ({ signal }) => fetchJson<{ tickets?: TaskTicket[] }>("/api/tasks", { signal }),
  });
  const tickets = React.useMemo(() => tasksQuery.data?.tickets ?? [], [tasksQuery.data?.tickets]);
  const loading = tasksQuery.isLoading;
  const error = tasksQuery.error instanceof Error ? tasksQuery.error.message : null;

  const invalidateTasks = React.useCallback(
    () => queryClient.invalidateQueries({ queryKey: tasksKeys.all }),
    [queryClient],
  );

  const handleCreate = React.useCallback(
    async (payload: TaskCreatePayload) => {
      const body: Record<string, unknown> = {
        title: payload.title,
        description: payload.description || null,
        status: payload.status,
        priority: payload.priority,
        assignees: taskAssigneesPayload(payload.assignees),
      };
      const agentId = primaryAgentId(payload.assignees);
      const userId = payload.assignees.find((assignee) => assignee.type === "user")?.id ?? null;
      body.assignee_type = agentId ? "agent" : "user";
      if (agentId) body.assignee_agent_id = agentId;
      else if (userId) body.assignee_user_id = userId;
      body.trigger_kind = payload.triggerKind;
      if (agentId) {
        if (payload.triggerKind === "schedule") {
          if (payload.startAt) body.start_at = payload.startAt;
          if (payload.cron) body.cron = payload.cron;
        } else if (payload.triggerKind === "drive_watch") {
          if (payload.watchFolderId) body.watch_folder_id = payload.watchFolderId;
        }
      }
      const res = await apiFetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `create failed ${res.status}`);
      }
      const result = (await res.json().catch(() => ({}))) as { ticket?: { id?: string } };
      await invalidateTasks();
      return result.ticket?.id ?? null;
    },
    [apiFetch, invalidateTasks],
  );

  // New task asks the person's own Project Manager, in its chat beside the
  // page: it gives the task to a person with task_assign, or puts it on an
  // agent's schedule with task_manage, and asks what it still needs. Each
  // press starts a new conversation. Without a Project Manager (not set up,
  // or not run by this person) New task opens the form.
  const manager = projectCreationAgent(runtimeAgents);
  const managerDock = useProjectManagerDock(manager, false, {
    surface: "tasks-dock",
    placeholder: t("Who should do what, and by when?"),
    onReplyEnded: () => void invalidateTasks(),
  });
  const requestCreate = () => {
    if (!manager) {
      setCreateOpen(true);
      return;
    }
    managerDock.start({
      title: t("New task"),
      summary: t("Say who should do it, what, and by when. A person gets it as a task with a due date; an agent runs it on a schedule."),
      prompt: t("I want to create a task. If it is for a person, give it to them with a due date. If an agent should do it, put it on that agent's schedule. Ask me if who or when is unclear."),
      icon: Plus,
      display: "summary",
    });
  };
  const requestCreateRef = React.useRef(requestCreate);
  requestCreateRef.current = requestCreate;

  // Linear-style "C" shortcut: start task creation when no editable
  // element is focused. Skip if any other dialog/menu/sheet is the active
  // overlay (the Base UI primitives manage their own focus traps so they
  // already swallow keystrokes; this guard is for the page-level case).
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "c" && event.key !== "C") return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          target.isContentEditable
        ) {
          return;
        }
      }
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      event.preventDefault();
      requestCreateRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const patchTicket = React.useCallback(
    async (ticketId: string, patch: Record<string, unknown>) => {
      const before = queryClient.getQueryData<{ tickets?: TaskTicket[] }>(tasksKeys.list(workspaceSlug));
      queryClient.setQueryData<{ tickets?: TaskTicket[] }>(tasksKeys.list(workspaceSlug), (current) => ({
        tickets: (current?.tickets ?? tickets).map((ticket) =>
          ticket.id === ticketId ? ({ ...ticket, ...patch } as TaskTicket) : ticket,
        ),
      }));
      try {
        const res = await apiFetch(`/api/tasks/${encodeURIComponent(ticketId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          throw new Error(text || `update failed ${res.status}`);
        }
        const body = (await res.json()) as { ticket?: TaskTicket };
        if (body.ticket) {
          queryClient.setQueryData<{ tickets?: TaskTicket[] }>(tasksKeys.list(workspaceSlug), (current) => ({
            tickets: (current?.tickets ?? tickets).map((ticket) =>
              ticket.id === ticketId
                ? {
                    ...ticket,
                    ...body.ticket,
                    assignee_agent: ticket.assignee_agent,
                    assignees: ticket.assignees,
                  }
                : ticket,
            ),
          }));
          if ("assignee_agent_id" in patch || "assignees" in patch) await invalidateTasks();
        }
      } catch (err) {
        queryClient.setQueryData(tasksKeys.list(workspaceSlug), before);
        globalThis.alert?.(`Couldn't update ticket: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [apiFetch, invalidateTasks, queryClient, tickets, workspaceSlug],
  );

  return (
    <DiscussionPanelLayout>
    <div className="@container/tasks flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-muted/20">
      {/* The bar runs edge to edge; what is in it sits in the page's column,
          so the title and the buttons line up with the calendar under them. */}
      <div className="border-b bg-background/95 px-4 py-3">
        <div className={cn(TASK_PAGE_COLUMN, "flex flex-wrap items-end gap-x-6 gap-y-3")}>
          <div className="min-w-0 flex-1 basis-72">
            <h1 className="text-xl font-semibold tracking-tight">{t("Tasks")}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("Work your agents run on a schedule, and tasks between people.")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label={t("View")}
              className="inline-flex h-8 overflow-hidden rounded-md border bg-background"
            >
              {TASK_PAGE_MODES.map(({ id, label, icon: Icon }, index) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={mode === id}
                  title={t(label)}
                  onClick={() => setMode(id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40",
                    index > 0 && "border-l",
                    mode === id ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Icon className="size-3.5" />
                  {/* On a phone only the chosen view keeps its word, so the
                      three views, Refresh and New task stay on one row. */}
                  <span className={cn(mode !== id && "@max-md/tasks:sr-only")}>{t(label)}</span>
                </button>
              ))}
            </div>
            <Button variant="outline" size="icon" aria-label={t("Refresh")} onClick={() => void invalidateTasks()} disabled={loading}>
              <RefreshCw className={cn("size-4", loading && "animate-spin")} />
            </Button>
            <Button onClick={requestCreate} className="gap-1.5">
              <Plus className="size-4" />
              {t("New task")}
              <kbd className="ml-1 hidden rounded border border-primary-foreground/20 px-1 text-[10px] text-primary-foreground/60 sm:inline-flex">
                C
              </kbd>
            </Button>
          </div>
        </div>
      </div>

      {error ? (
        <div className="px-4 pt-3">
          <div className={cn(TASK_PAGE_COLUMN, "rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive")}>
            {error}
          </div>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 overflow-hidden px-4 py-3">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {view === "list" ? (
            <TaskListView
              tickets={tickets}
              loading={loading}
              memberById={memberById}
              onOpen={openTicket}
              onMove={(ticketId, status) => void patchTicket(ticketId, { status })}
            />
          ) : loading ? (
            <TaskScheduleSkeleton />
          ) : (
            <TaskScheduleView
              tickets={tickets}
              memberById={memberById}
              group={scheduleGroup}
              onOpen={openTicket}
            />
          )}
        </div>
      </div>

      <TaskCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        runtimeConversations={runtimeConversations}
        runtimeAgentsLoading={runtimeAgentsLoading}
        members={taskOptions.members}
        callerUserId={taskOptions.callerUserId}
        membersLoading={taskOptions.loading}
        onCreate={handleCreate}
      />
    </div>
    {managerDock.dock}
    </DiscussionPanelLayout>
  );
}

type TaskPageMode = "calendar" | "assignee" | "list";

const TASK_PAGE_MODES: { id: TaskPageMode; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "calendar", label: "Calendar", icon: CalendarDays },
  { id: "assignee", label: "By assignee", icon: Users },
  { id: "list", label: "List", icon: ListTodo },
];

function TaskScheduleSkeleton() {
  return (
    <div className={cn(TASK_PAGE_COLUMN, "space-y-3")}>
      <div className="flex items-center justify-between px-1">
        <Skeleton className="h-4 w-32" />
        <div className="flex gap-1">
          <Skeleton className="size-7 rounded-md" />
          <Skeleton className="size-7 rounded-md" />
        </div>
      </div>
      <div className="overflow-hidden rounded-xl border bg-background">
        <div className="grid grid-cols-7 border-b bg-muted/30">
          {[0, 1, 2, 3, 4, 5, 6].map((day) => (
            <div key={day} className="flex justify-center py-2">
              <Skeleton className="h-4 w-12" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {[0, 1, 2, 3, 4, 5, 6].map((day) => (
            <div key={day} className={cn("min-h-[200px] p-1.5", day > 0 && "border-l")}>
              {day % 3 === 2 ? <Skeleton className="h-10 w-full rounded-md" /> : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Back goes to the agent's Tasks tab for a task an agent runs, and to the
 * list at /hq/tasks otherwise. `back` names the way back outright, for a host
 * that is neither: the Inbox opens a task beside its list, so Back returns to
 * the list. */
export function TaskDetailPage({ ticketId, back }: {
  ticketId: string;
  back?: { href: string; label: string };
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const workspaceSlug = useWorkspaceSlug();
  const searchParams = useSearchParams();
  const { conversations, runtimeAgentsLoading } = useChatConversations();
  const runtimeConversations = React.useMemo(
    () =>
      conversations.filter(
        (conversation) =>
          conversation.runtimeAgentSlug &&
          conversation.id === `cv_agent_${conversation.runtimeAgentSlug}`,
      ),
    [conversations],
  );
  const { members, callerUserId, loading: optionsLoading } = useTaskOptions();
  const { folders } = useFolderTree();
  const memberById = React.useMemo(() => {
    const map = new Map<string, TaskAssigneeMember>();
    for (const member of members) map.set(member.userId, member);
    return map;
  }, [members]);
  const detailAgentOptions = React.useMemo(
    () =>
      runtimeConversations
        .map((conversation) =>
          conversation.runtimeAgentId
            ? {
                id: conversation.runtimeAgentId,
                label: conversation.title,
                slug: conversation.runtimeAgentSlug,
              }
            : null,
        )
        .filter(Boolean) as TaskAgentOption[],
    [runtimeConversations],
  );

  const [cronBuilderOpen, setCronBuilderOpen] = React.useState(false);
  // The properties rail sits beside the conversation when there's room for it,
  // and the two states below decide when there isn't: `detailsOpen` opens it as
  // an overlay on a narrow pane, and an open thread panel takes its place until
  // the pane is wide enough for all three columns.
  const [detailsOpen, setDetailsOpen] = React.useState(false);
  const [threadOpen, setThreadOpen] = React.useState(false);
  // Written out in full rather than composed — Tailwind only sees literals.
  const railVisibility = threadOpen ? "hidden @6xl/tasks:block" : "hidden @4xl/tasks:block";
  const detailsButtonVisibility = threadOpen ? "@6xl/tasks:hidden" : "@4xl/tasks:hidden";

  const {
    query: tasksQuery, ticket, agent, isAgentTask, agentChatHref, agentTasksHref,
  } = useTaskDetail(ticketId);
  const backHref = React.useMemo(() => {
    if (back) return back.href;
    if (isAgentTask && agentTasksHref) return agentTasksHref;
    const view = searchParams?.get("view");
    const base = tasksCanonicalPath(workspaceSlug);
    return view === "list" ? `${base}?view=list` : `${base}?view=schedule`;
  }, [agentTasksHref, back, isAgentTask, searchParams, workspaceSlug]);
  const backLabel = back ? back.label : t("Tasks");
  const loading = tasksQuery.isLoading;
  const error =
    tasksQuery.error instanceof Error
      ? tasksQuery.error.message
      : !tasksQuery.isLoading && !ticket
        ? t("Ticket not found.")
        : null;

  const invalidateTicketQueries = React.useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: tasksKeys.all }),
        queryClient.invalidateQueries({ queryKey: tasksKeys.comments(ticketId) }),
      ]),
    [queryClient, ticketId],
  );

  const patchMutation = useMutation({
    mutationFn: async (body: Record<string, unknown>) => {
      const res = await apiFetch(`/api/tasks/${encodeURIComponent(ticketId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `update failed ${res.status}`);
      }
      return (await res.json()) as { ticket?: TaskTicket };
    },
    onMutate: async (body) => {
      if (!ticket) return null;
      await queryClient.cancelQueries({ queryKey: tasksKeys.list(workspaceSlug) });
      const previous = queryClient.getQueryData<{ tickets?: TaskTicket[] }>(tasksKeys.list(workspaceSlug));
      const optimisticAssignees = parseTaskAssigneePayload(body.assignees, detailAgentOptions);
      queryClient.setQueryData<{ tickets?: TaskTicket[] }>(tasksKeys.list(workspaceSlug), (current) => ({
        tickets: (current?.tickets ?? []).map((entry) =>
          entry.id === ticketId
            ? ({
                ...entry,
                ...body,
                assignees: optimisticAssignees ?? entry.assignees,
              } as TaskTicket)
            : entry,
        ),
      }));
      return { previous, optimisticAssignees };
    },
    onError: (err, _body, context) => {
      if (context?.previous) queryClient.setQueryData(tasksKeys.list(workspaceSlug), context.previous);
      globalThis.alert?.(
        t("Couldn't update ticket: {error}", {
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    },
    onSuccess: async (result, body, context) => {
      if (result.ticket) {
        queryClient.setQueryData<{ tickets?: TaskTicket[] }>(tasksKeys.list(workspaceSlug), (current) => ({
          tickets: (current?.tickets ?? []).map((entry) =>
            entry.id === ticketId
              ? ({
                  ...entry,
                  ...result.ticket,
                  assignee_agent: entry.assignee_agent,
                  assignees: context?.optimisticAssignees ?? entry.assignees,
                } as TaskTicket)
              : entry,
          ),
        }));
      }
      if ("assignee_agent_id" in body || "assignees" in body) {
        await invalidateTicketQueries();
      }
    },
  });

  const patch = React.useCallback(
    (body: Record<string, unknown>) => {
      if (!ticket) return;
      patchMutation.mutate(body);
    },
    [patchMutation, ticket],
  );

  const runAgentMutation = useMutation({
    mutationFn: async () => {
      const res = await apiFetch(`/api/tasks/${encodeURIComponent(ticketId)}/run`, { method: "POST" });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `run failed ${res.status}`);
      }
    },
    onError: (err) => {
      globalThis.alert?.(
        t("Couldn't run agent: {error}", {
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    },
    onSuccess: invalidateTicketQueries,
  });

  const runAgentNow = React.useCallback(() => {
    if (!ticket) return;
    runAgentMutation.mutate();
  }, [runAgentMutation, ticket]);

  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const deleteMutation = useMutation({
    mutationFn: async () => {
      const res = await apiFetch(`/api/tasks/${encodeURIComponent(ticketId)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `delete failed ${res.status}`);
      }
    },
    onSuccess: async () => {
      queryClient.setQueryData<{ tickets?: TaskTicket[] }>(tasksKeys.list(workspaceSlug), (current) => ({
        tickets: (current?.tickets ?? []).filter((entry) => entry.id !== ticketId),
      }));
      queryClient.removeQueries({ queryKey: tasksKeys.comments(ticketId) });
      await queryClient.invalidateQueries({ queryKey: tasksKeys.all });
      setDeleteOpen(false);
      updateShellUrl(backHref);
    },
    onError: (err) => {
      globalThis.alert?.(
        t("Couldn't delete task: {error}", {
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    },
  });

  const saving = patchMutation.isPending;
  const running = runAgentMutation.isPending;
  const deleting = deleteMutation.isPending;

  if (loading) {
    return (
      <div className="@container/tasks flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-muted/20">
        <div className="flex items-center gap-3 border-b bg-background/95 px-4 py-3">
          <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => updateShellUrl(backHref)}>
            <ArrowLeft className="size-4" />
            {backLabel}
          </Button>
          <Skeleton className="h-5 w-48" />
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="min-w-0 flex-1 space-y-4 bg-background p-6">
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-24 w-full rounded-lg" />
            <Skeleton className="h-40 w-full rounded-lg" />
          </div>
          <div className="hidden w-[320px] shrink-0 space-y-3 border-l bg-background p-4 @4xl/tasks:block">
            <Skeleton className="h-[148px] w-full rounded-xl" />
            <Skeleton className="h-[124px] w-full rounded-xl" />
          </div>
        </div>
      </div>
    );
  }

  if (!ticket) {
    return (
      <div className="@container/tasks flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-muted/20">
        <div className="flex items-center gap-3 border-b bg-background/95 px-4 py-3">
          <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => updateShellUrl(backHref)}>
            <ArrowLeft className="size-4" />
            {backLabel}
          </Button>
        </div>
        <div className="m-6 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          {error ?? t("Ticket not found.")}
        </div>
      </div>
    );
  }

  return (
    <div className="@container/tasks flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-muted/20">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-background/95 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => updateShellUrl(backHref)}>
            <ArrowLeft className="size-4" />
            {backLabel}
          </Button>
          <span className="hidden text-xs text-muted-foreground sm:inline">
            #{ticket.id.slice(0, 8)}
          </span>
          <span className="hidden items-center gap-1 text-xs text-muted-foreground sm:inline-flex">
            <AtSign className="size-3.5" />
            <span className="max-w-[180px] truncate">
              {taskAssigneeSelectionFromTicket(ticket).length > 0
                ? taskAssigneeSelectionFromTicket(ticket)
                    .slice(0, 2)
                    .map((assignee) =>
                      assignee.type === "agent"
                        ? ticket.assignees?.find((entry) => entry.agent_id === assignee.id)?.agent?.name ?? t("Agent")
                        : memberShortName(
                            memberById.get(assignee.id) ?? {
                              userId: assignee.id,
                              email: null,
                              name: null,
                              avatarUrl: null,
                              role: "member",
                            },
                          ),
                    )
                    .join(", ")
                : t("Unassigned")}
            </span>
          </span>
          {isAgentTask ? (
            <Badge variant="secondary" className="gap-1.5">
              <span className={cn("size-1.5 rounded-full", ticket.status === "in_progress" ? "bg-emerald-500" : "bg-muted-foreground/50")} />
              {t(ticket.status === "in_progress" ? "Scheduled" : ticket.status === "done" ? "Stopped" : "Paused")}
            </Badge>
          ) : ticket.run_status ? <TaskRunStatusBadge status={ticket.run_status} /> : null}
        </div>
        <div className="flex items-center gap-2">
          {isAgentTask && (
            <Button
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={() => patch({ status: ticket.status === "in_progress" ? "backlog" : "in_progress" })}
            >
              {ticket.status === "in_progress" ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
              {t(ticket.status === "in_progress" ? "Pause" : "Resume")}
            </Button>
          )}
          {primaryAgentId(taskAssigneeSelectionFromTicket(ticket)) ? (
            <Button
              size="sm"
              className="gap-1.5"
              onClick={() => void runAgentNow()}
              disabled={running || ticket.run_status === "running"}
            >
              {running ? <RefreshCw className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
              {t("Run now")}
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={t("Refresh")}
            onClick={() => void invalidateTicketQueries()}
          >
            <RefreshCw className={cn("size-4", saving && "animate-spin")} />
          </Button>
          {/* Only offered while the rail is folded away — where it sits beside
              the conversation, this button would do nothing. */}
          <Button
            variant="outline"
            size="sm"
            className={cn("gap-1.5", detailsButtonVisibility)}
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((open) => !open)}
          >
            <PanelRight className="size-4" />
            {t("Details")}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="outline" size="icon-sm" aria-label={t("More actions")} />
              }
            >
              <MoreHorizontal className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem
                variant="destructive"
                onClick={() => {
                  setTimeout(() => setDeleteOpen(true), 0);
                }}
              >
                <Trash2 className="size-3.5" />
                <span className="truncate">{t("Delete task")}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Body: the ticket's discussion channel takes the pane, with the
          properties rail beside it. The ticket itself (title + description) is
          the channel's opening block, so the thing being discussed is the first
          thing read and the conversation gets the width the old card feed
          didn't have. */}
      <div className="relative flex min-h-0 flex-1">
        <main className="flex min-w-0 flex-1 flex-col bg-background">
          <TicketConversation
            key={ticketId}
            ticketId={ticketId}
            agentTask={isAgentTask}
            ticketRunning={ticket.run_status === "running"}
            defaultRecipient={isAgentTask && agent?.slug ? { kind: "agent", ref: agent.slug } : null}
            agents={[...new Set(
              [ticket.assignee_agent?.slug, ...(ticket.assignees ?? []).map((entry) => entry.agent?.slug)]
                .filter((slug): slug is string => Boolean(slug)),
            )]}
            onThreadOpenChange={setThreadOpen}
            intro={
              // No border-b: the stream's first day divider (今日) is the
              // separator — two stacked rules read as clutter.
              <div className="px-4 pt-5 pb-4 @4xl/tasks:px-6">
                {isAgentTask && agentChatHref && (
                  <button
                    type="button"
                    onClick={() => updateShellUrl(agentChatHref)}
                    className="mb-3 inline-flex max-w-full items-center gap-1.5 rounded-md text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <AtSign className="size-3.5 shrink-0" />
                    <span className="truncate">{agent?.name}</span>
                    <span className="shrink-0">· {t("Open chat")}</span>
                  </button>
                )}
                <FieldLabel>{t("Task name")}</FieldLabel>
                <input
                  defaultValue={ticket.title}
                  onBlur={(event) => {
                    const value = event.target.value.trim();
                    if (value && value !== ticket.title) void patch({ title: value });
                  }}
                  className="-mx-2 mt-1 w-[calc(100%+1rem)] rounded-md bg-transparent px-2 py-1 text-2xl font-semibold tracking-tight outline-none transition-colors placeholder:text-muted-foreground hover:bg-muted/40 focus:bg-muted/30 focus:ring-2 focus:ring-ring/40"
                  aria-label={t("Task name")}
                  placeholder={t("Untitled task")}
                />
                {isAgentTask && (
                  // The one place a task's schedule is read and changed. The
                  // rail beside it used to repeat both fields ("Next run",
                  // "Repeat"), the second in UTC while this card shows the
                  // reader's clock: two cards, two answers.
                  <div className="mt-4 grid gap-4 rounded-xl border bg-muted/20 p-4 @lg/tasks:grid-cols-2">
                    <div className="min-w-0">
                      <FieldLabel>{t("Schedule")}</FieldLabel>
                      {ticket.trigger_kind === "drive_watch" ? (
                        <p className="mt-1 flex items-start gap-2 text-sm">
                          <FolderTree className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                          <span className="min-w-0 break-words">{t("Drive watch")}</span>
                        </p>
                      ) : (
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <button
                                type="button"
                                disabled={saving}
                                className="mt-1 flex max-w-full items-start gap-2 rounded-md text-left text-sm disabled:cursor-default hover:enabled:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              />
                            }
                          >
                            <CalendarClock className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                            <span className="min-w-0 break-words">
                              {ticket.cron ? humanizeCron(ticket.cron, t, { localTime: true }) : t("One-shot")}
                            </span>
                            <Pencil className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="start" className="w-64">
                            {TASK_CRON_PRESETS.map((preset) => (
                              <DropdownMenuItem
                                key={preset.id}
                                onClick={() => {
                                  if ((ticket.cron ?? null) !== preset.expr) {
                                    void patch({ cron: preset.expr });
                                  }
                                }}
                              >
                                {/* A preset's cron is in UTC ("0 9 * * *"): name it by the
                                    reader's clock, as the card does once it is picked. */}
                                <span className="truncate">{presetLabel(preset, t)}</span>
                                {(preset.expr ?? null) === (ticket.cron ?? null) ? (
                                  <Check className="ml-auto size-3.5 text-muted-foreground" />
                                ) : null}
                              </DropdownMenuItem>
                            ))}
                            <DropdownMenuItem
                              onClick={() => {
                                // Base UI's `MenuItem` activates via `onClick` —
                                // its `onSelect` is the native DOM text-selection
                                // event and never fires. Defer the dialog open to
                                // the next tick so the closing menu's focus
                                // restoration doesn't fight with the dialog mount.
                                setTimeout(() => setCronBuilderOpen(true), 0);
                              }}
                            >
                              <span className="truncate">{t("Custom…")}</span>
                              {ticket.cron && !TASK_CRON_PRESETS.some((preset) => preset.expr === ticket.cron) ? (
                                <Check className="ml-auto size-3.5 text-muted-foreground" />
                              ) : null}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                    <div className="min-w-0">
                      <FieldLabel>{t("Next run")}</FieldLabel>
                      {ticket.trigger_kind === "drive_watch" ? (
                        <p className="mt-1 text-sm">
                          {ticket.status !== "in_progress"
                            ? t(ticket.status === "done" ? "Stopped" : "Paused")
                            : t("When new files arrive")}
                        </p>
                      ) : (
                        <NextRunField
                          startAt={ticket.start_at}
                          // Paused or stopped, nothing runs: say that, and
                          // keep the stored time open to change.
                          stateLabel={ticket.status === "in_progress" ? null : t(ticket.status === "done" ? "Stopped" : "Paused")}
                          disabled={saving}
                          onChange={(startAt) => void patch({ start_at: startAt })}
                        />
                      )}
                    </div>
                  </div>
                )}
                {isAgentTask ? (
                  // Always open: the first three lines say what the task does,
                  // and "Show more" unfolds the rest in place.
                  <section className="mt-4 rounded-xl border px-4 py-3">
                    <h3 className="text-sm font-medium">{t("Instructions")}</h3>
                    <TicketDescription value={ticket.description ?? ""} onSave={(next) => patch({ description: next })} clampLines={3} />
                  </section>
                ) : (
                  <div className="mt-4 border-t pt-3">
                    <FieldLabel>{t("Description")}</FieldLabel>
                    <TicketDescription value={ticket.description ?? ""} onSave={(next) => patch({ description: next })} />
                  </div>
                )}
                {isAgentTask && <h2 className="mt-6 text-sm font-medium">{t("Activity and results")}</h2>}
              </div>
            }
          />
        </main>

        <aside
          className={cn(
            // Folded away: an overlay the Details button opens. With room for
            // it: a static rail that is simply always there.
            "absolute inset-y-0 right-0 z-20 w-[min(21rem,92%)] overflow-y-auto border-l bg-background shadow-xl",
            "@4xl/tasks:static @4xl/tasks:z-auto @4xl/tasks:w-[320px] @4xl/tasks:shrink-0 @4xl/tasks:shadow-none",
            detailsOpen ? "block" : railVisibility,
          )}
        >
          <div className="space-y-4 p-3">
            <TaskPeopleCard
              ticket={ticket}
              members={members}
              memberById={memberById}
              agentOptions={detailAgentOptions}
              callerUserId={callerUserId}
              disabled={saving}
              membersLoading={optionsLoading}
              agentsLoading={runtimeAgentsLoading}
              onChange={(next) => {
                const body: Record<string, unknown> = {
                  assignees: taskAssigneesPayload(next),
                };
                const nextAgentId = primaryAgentId(next);
                if (!nextAgentId && ticket.trigger_kind === "drive_watch") {
                  body.trigger_kind = "schedule";
                }
                void patch(body);
              }}
            />
            {/* An agent's task on a schedule has nothing left to set here: its
                schedule is in the card under its name. The card stays for a
                to-do (status, priority) and for a task that watches a folder. */}
            {(!isAgentTask || ticket.trigger_kind === "drive_watch") && (
            <section className="overflow-hidden rounded-xl border bg-background shadow-sm">
              <div className="flex items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground">
                <span>{t(isAgentTask ? "Task settings" : "Properties")}</span>
              </div>
              <div className="border-t py-1">
                {!isAgentTask && (
                  <>
                    <PropertyRow label={t("Status")}>
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <button
                              type="button"
                              disabled={saving}
                              className={cn(PROPERTY_TRIGGER_CLASS)}
                            />
                          }
                        >
                          <StatusIndicator status={ticket.status} />
                          <span className="truncate">{t(statusLabel(ticket.status))}</span>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-56">
                          {TASK_COLUMNS.map((column) => (
                            <DropdownMenuItem
                              key={column.id}
                              onClick={() => {
                                if (column.id !== ticket.status) {
                                  void patch({ status: column.id });
                                }
                              }}
                            >
                              <StatusIndicator status={column.id} />
                              <span className="truncate">{t(column.label)}</span>
                              {column.id === ticket.status ? (
                                <Check className="ml-auto size-3.5 text-muted-foreground" />
                              ) : null}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </PropertyRow>

                    <PropertyRow label={t("Priority")}>
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <button
                              type="button"
                              disabled={saving}
                              className={cn(PROPERTY_TRIGGER_CLASS)}
                            />
                          }
                        >
                          <TaskPriorityDot priority={ticket.priority} />
                          <span className="truncate">{t(priorityLabel(ticket.priority))}</span>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-48">
                          {TASK_PRIORITIES.map((priority) => (
                            <DropdownMenuItem
                              key={priority}
                              onClick={() => {
                                if (priority !== ticket.priority) {
                                  void patch({ priority });
                                }
                              }}
                            >
                              <TaskPriorityDot priority={priority} />
                              <span className="truncate">{t(priorityLabel(priority))}</span>
                              {priority === ticket.priority ? (
                                <Check className="ml-auto size-3.5 text-muted-foreground" />
                              ) : null}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </PropertyRow>
                  </>
                )}

                {/* Schedule or Drive watch. Every task is on a schedule unless
                    New task set it to watch a folder, so the choice shows only
                    on a watching task, where it is the way back to a schedule. */}
                {ticket.trigger_kind === "drive_watch" && (
                <PropertyRow label={t("Trigger")}>
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <button
                          type="button"
                          disabled={
                            !primaryAgentId(taskAssigneeSelectionFromTicket(ticket)) || saving
                          }
                          className={cn(PROPERTY_TRIGGER_CLASS)}
                        />
                      }
                    >
                      <TriggerIcon kind={ticket.trigger_kind} />
                      <span className="truncate">{t(triggerLabelKey(ticket.trigger_kind))}</span>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-72">
                      <TriggerOptionItem
                        icon={<Clock className="size-4 text-muted-foreground" />}
                        title={t("Schedule")}
                        hint={t("Run at a start time, or on a recurring schedule")}
                        selected={false}
                        onSelect={() => void patch({ trigger_kind: "schedule" })}
                      />
                      <TriggerOptionItem
                        icon={<FolderTree className="size-4 text-muted-foreground" />}
                        title={t("Drive watch")}
                        hint={t("Run when new files appear in a folder")}
                        selected
                        onSelect={() => undefined}
                      />
                    </DropdownMenuContent>
                  </DropdownMenu>
                </PropertyRow>
                )}

                {ticket.trigger_kind === "drive_watch" ? (
                  <>
                    <PropertyRow label={t("Watched folder")}>
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <button
                              type="button"
                              disabled={folders.length === 0 || saving}
                              className={cn(PROPERTY_TRIGGER_CLASS)}
                            />
                          }
                        >
                          <FolderTree className="size-3.5 text-muted-foreground" />
                          <span className="truncate">
                            {folders.find((folder) => folder.id === ticket.watch_folder_id)?.path
                              ?? t("No folders")}
                          </span>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="max-h-72 w-72 overflow-y-auto">
                          {folders.length === 0 ? (
                            <DropdownMenuItem disabled>{t("No folders")}</DropdownMenuItem>
                          ) : (
                            folders.map((folder) => (
                              <DropdownMenuItem
                                key={folder.id}
                                onClick={() => {
                                  if (folder.id !== ticket.watch_folder_id) {
                                    void patch({ watch_folder_id: folder.id });
                                  }
                                }}
                              >
                                <FolderTree className="size-3.5 text-muted-foreground" />
                                <span className="truncate">{folder.path}</span>
                                {folder.id === ticket.watch_folder_id ? (
                                  <Check className="ml-auto size-3.5 text-muted-foreground" />
                                ) : null}
                              </DropdownMenuItem>
                            ))
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </PropertyRow>
                    {ticket.watch_last_seen_at ? (
                      <PropertyRow label={t("Last scan")}>
                        <span className="px-1.5 py-1 text-xs text-muted-foreground">
                          {formatTaskDate(ticket.watch_last_seen_at)}
                        </span>
                      </PropertyRow>
                    ) : null}
                  </>
                ) : isAgentTask ? null : (
                  // An agent's task reads and changes its schedule in the card
                  // under its name. A person's task has a due date instead: it
                  // lives in start_at, which nothing runs for a person
                  // (docs/tasks.md#tasks-for-people-task_assign-runtime-0384).
                  <PropertyRow label={t("Due")}>
                    <input
                      type="datetime-local"
                      aria-label={t("Due")}
                      value={toDateTimeLocal(ticket.start_at)}
                      onChange={(event) => {
                        const value = event.target.value
                          ? new Date(event.target.value).toISOString()
                          : null;
                        void patch({ start_at: value });
                      }}
                      disabled={saving}
                      className={cn(
                        "w-full rounded-md bg-transparent px-1.5 py-1 text-sm outline-none transition-colors hover:bg-muted/50 focus:bg-muted/40 disabled:cursor-not-allowed disabled:opacity-60",
                        isTaskOverdue(ticket, new Date()) && "text-destructive",
                      )}
                    />
                  </PropertyRow>
                )}
              </div>
            </section>
            )}

            <section className="overflow-hidden rounded-xl border bg-background shadow-sm">
              <div className="flex items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground">
                <span>{t("Activity")}</span>
              </div>
              <div className="border-t py-1">
                {/* Nothing runs a person's task: "Not scheduled" would only confuse. */}
                {isAgentTask || ticket.run_status ? (
                  <PropertyRow label={t("Run status")}>
                    {ticket.run_status ? (
                      <TaskRunStatusBadge status={ticket.run_status} />
                    ) : (
                      <span className="px-1.5 py-1 text-[11px] text-muted-foreground">
                        {t("Not scheduled")}
                      </span>
                    )}
                  </PropertyRow>
                ) : null}
                {ticket.last_run_at ? (
                  <PropertyRow label={t("Last run")}>
                    <span className="px-1.5 py-1 text-[11px] text-muted-foreground">
                      {formatTaskDate(ticket.last_run_at)}
                    </span>
                  </PropertyRow>
                ) : null}
                {ticket.last_run_error ? (
                  <div className="px-3 py-1">
                    <p className="rounded-md border border-destructive/20 bg-destructive/5 p-2 text-xs text-destructive">
                      {ticket.last_run_error}
                    </p>
                  </div>
                ) : null}
                {ticket.linked_session_id ? (
                  <PropertyRow label={t("Chat")}>
                    <a
                      href={`${buildModuleUrl(workspaceSlug, "chat", "Direct messages")}?${new URLSearchParams(
                        ticket.assignee_agent?.slug
                          ? { agent: ticket.assignee_agent.slug, thread: ticket.linked_session_id }
                          : { thread: ticket.linked_session_id },
                      ).toString()}`}
                      className="inline-flex min-w-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
                    >
                      <ExternalLink className="size-3 shrink-0" />
                      <span className="truncate">{t("Open chat session")}</span>
                    </a>
                  </PropertyRow>
                ) : null}
                <PropertyRow label={t("Created")}>
                  <span className="px-1.5 py-1 text-[11px] text-muted-foreground">
                    {formatTaskDate(ticket.created_at)}
                  </span>
                </PropertyRow>
                <PropertyRow label={t("Updated")}>
                  <span className="px-1.5 py-1 text-[11px] text-muted-foreground">
                    {formatTaskDate(ticket.updated_at)}
                  </span>
                </PropertyRow>
              </div>
            </section>

            {saving ? (
              <div className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
                <RefreshCw className="size-3.5 animate-spin" />
                {t("Saving")}
              </div>
            ) : null}
          </div>
        </aside>

        {/* Tapping outside closes the overlay form of the rail; at `@3xl` the
            rail is static, so there is nothing to dismiss. */}
        {detailsOpen ? (
          <button
            type="button"
            aria-label={t("Close")}
            onClick={() => setDetailsOpen(false)}
            className="absolute inset-0 z-10 cursor-default bg-foreground/10 @4xl/tasks:hidden"
          />
        ) : null}
      </div>
      <CronBuilderDialog
        open={cronBuilderOpen}
        initialCron={ticket.cron}
        onOpenChange={setCronBuilderOpen}
        onCommit={(next) => {
          if ((ticket.cron ?? null) !== next) {
            void patch({ cron: next });
          }
        }}
      />
      <Dialog
        open={deleteOpen}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeleteOpen(false);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t('Delete "{name}"?', { name: ticket.title })}
            </DialogTitle>
            <DialogDescription>
              {t("This permanently deletes this task and its activity feed. This can't be undone.")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={deleting}
              onClick={() => setDeleteOpen(false)}
            >
              {t("Cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={() => deleteMutation.mutate()}
            >
              {deleting ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Trash2 className="size-3.5" />
              )}
              {t("Delete task")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const PROPERTY_TRIGGER_CLASS =
  "inline-flex max-w-full min-h-7 items-center gap-1.5 rounded-md px-1.5 py-1 text-sm text-foreground outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-60";

/**
 * A repeat preset as the schedule card names it: by the reader's clock where
 * the preset has a time of day (its cron is UTC, so "Every day at 9am" is
 * 18:00 in Tokyo), and by its own label where it has none ("Every hour").
 */
function presetLabel(preset: (typeof TASK_CRON_PRESETS)[number], t: ReturnType<typeof useT>): string {
  if (!preset.expr) return t(preset.label);
  const fields = preset.expr.split(/\s+/);
  const fixedTime = /^\d+$/.test(fields[0] ?? "") && /^\d+$/.test(fields[1] ?? "");
  return fixedTime ? humanizeCron(preset.expr, t, { localTime: true }) : t(preset.label);
}

/**
 * When a task runs next, changed in place: the time swaps for a date-and-time
 * input, saved once on leaving it (Enter too; Escape keeps the old time).
 */
function NextRunField({ startAt, stateLabel, disabled, onChange }: {
  startAt: string | null;
  /** Shown instead of the time while nothing will run ("Paused"). */
  stateLabel: string | null;
  disabled?: boolean;
  onChange: (startAt: string | null) => void;
}) {
  const t = useT();
  const [editing, setEditing] = React.useState(false);
  const cancelled = React.useRef(false);
  if (editing) {
    return (
      <input
        type="datetime-local"
        autoFocus
        aria-label={t("Next run")}
        defaultValue={toDateTimeLocal(startAt)}
        onKeyDown={(event) => {
          if (event.key === "Escape") cancelled.current = true;
          if (event.key === "Escape" || event.key === "Enter") event.currentTarget.blur();
        }}
        onBlur={(event) => {
          setEditing(false);
          const value = event.target.value;
          if (cancelled.current || value === toDateTimeLocal(startAt)) return;
          onChange(value ? new Date(value).toISOString() : null);
        }}
        className="mt-0.5 w-full max-w-56 rounded-md border bg-background px-1.5 py-0.5 text-sm outline-none focus:ring-2 focus:ring-ring/40"
      />
    );
  }
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        cancelled.current = false;
        setEditing(true);
      }}
      className="mt-1 flex max-w-full items-start gap-2 rounded-md text-left text-sm disabled:cursor-default hover:enabled:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="min-w-0 break-words">
        {stateLabel ?? (startAt ? formatTaskDate(startAt) : t("Not scheduled"))}
      </span>
      <Pencil className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
    </button>
  );
}

function PropertyRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-2 px-3 py-1">
      <div className="w-[96px] shrink-0 pt-1.5 text-xs text-muted-foreground">{label}</div>
      <div className="flex min-w-0 flex-1 items-center">{children}</div>
    </div>
  );
}

function TriggerOptionItem({
  icon,
  title,
  hint,
  selected,
  disabled,
  onSelect,
}: {
  icon: React.ReactNode;
  title: string;
  hint: string;
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem
      disabled={disabled}
      onClick={onSelect}
      className="items-start gap-2 py-1.5"
    >
      <span className="mt-0.5 flex shrink-0 items-center">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm">{title}</span>
        <span className="text-[11px] leading-snug text-muted-foreground">{hint}</span>
      </span>
      {selected ? (
        <Check className="mt-1 size-3.5 shrink-0 text-muted-foreground" />
      ) : null}
    </DropdownMenuItem>
  );
}

/** Quiet eyebrow naming an editable field, so the heading and the body below
 *  read as two labelled parts rather than one undifferentiated block. */
function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground/80">
      {children}
    </div>
  );
}

/** One line of the description's text-sm/leading-6 body (1.5rem). */
const DESCRIPTION_LINE_PX = 24;
/** Softens the clamp cut. A mask fades the content itself, so it survives the
 *  block's hover tint where a background gradient would seam. A short preview
 *  fades only its last line, so the lines above it stay readable. */
function descriptionFade(lines: number): string {
  return `linear-gradient(to bottom, #000 calc(100% - ${lines <= 3 ? 1.5 : 2.5}rem), transparent)`;
}

/**
 * The ticket description: rendered Markdown at rest, a plain editor on click.
 * Task bodies are written as Markdown (numbered steps, backticked skill and
 * file names) and read far more often than they're edited, so the raw source
 * in a fixed-height always-on textarea was the wrong resting state. A long
 * body clamps to `clampLines` (six; an agent task's instructions, three) under
 * a "Show more" so the discussion below it stays on screen; the editor
 * autosizes to its content — never an inner scrollbar — and Escape abandons
 * the edit.
 */
function TicketDescription({
  value,
  onSave,
  clampLines = 6,
}: {
  value: string;
  onSave: (next: string) => void;
  clampLines?: number;
}) {
  const clampPx = clampLines * DESCRIPTION_LINE_PX;
  const t = useT();
  const [editing, setEditing] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);
  const [overflowing, setOverflowing] = React.useState(false);
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const cancelledRef = React.useRef(false);

  // Whether the body is long enough to clamp depends on the rendered height,
  // which changes with the pane width (the rail folding in and out) as much as
  // with the text — so measure, and keep measuring.
  React.useEffect(() => {
    if (editing) return;
    const el = contentRef.current;
    if (!el) return;
    const measure = () => setOverflowing(el.scrollHeight > clampPx + 4);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [clampPx, editing, value]);
  const autosize = React.useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, []);
  React.useEffect(() => {
    if (!editing) return;
    cancelledRef.current = false;
    autosize();
    const el = textareaRef.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, [editing, autosize]);

  if (!editing) {
    const empty = value.trim().length === 0;
    const clamped = overflowing && !expanded;
    const fade = descriptionFade(clampLines);
    return (
      <div className="mt-1">
        <div
          role="button"
          tabIndex={0}
          aria-label={t("Edit")}
          onClick={(event) => {
            // A link inside the rendered description navigates; it must not
            // also flip the block into the editor.
            if ((event.target as HTMLElement).closest("a")) return;
            setEditing(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              setEditing(true);
            }
          }}
          className="-mx-2 w-[calc(100%+1rem)] cursor-text rounded-md px-2 py-1.5 transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <div
            ref={contentRef}
            className="overflow-hidden"
            style={
              clamped
                ? {
                    maxHeight: clampPx,
                    maskImage: fade,
                    WebkitMaskImage: fade,
                  }
                : undefined
            }
          >
            {empty ? (
              <span className="text-sm leading-6 text-muted-foreground">
                {t("Goal, context, acceptance criteria...")}
              </span>
            ) : (
              <TaskFeedMarkdown text={value} />
            )}
          </div>
        </div>
        {overflowing ? (
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="-ml-2 mt-0.5 inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <ChevronDown
              aria-hidden
              className={cn("size-3.5 transition-transform", expanded && "rotate-180")}
            />
            {expanded ? t("Show less") : t("Show more")}
          </button>
        ) : null}
      </div>
    );
  }
  return (
    <textarea
      ref={textareaRef}
      defaultValue={value}
      onInput={autosize}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          cancelledRef.current = true;
          event.currentTarget.blur();
        }
      }}
      onBlur={(event) => {
        const next = event.target.value;
        setEditing(false);
        if (!cancelledRef.current && value !== next) onSave(next);
      }}
      className="mt-1 min-h-[88px] w-full resize-none overflow-hidden rounded-lg border bg-background px-3 py-2.5 text-sm leading-6 outline-none transition-shadow placeholder:text-muted-foreground focus:ring-2 focus:ring-ring/40"
      placeholder={t("Goal, context, acceptance criteria...")}
    />
  );
}

function StatusIndicator({ status, className }: { status: TaskStatus; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-2.5 shrink-0 rounded-full",
        status === "backlog" && "border-2 border-muted-foreground/40 bg-transparent",
        status === "in_progress" && "bg-amber-500",
        status === "done" && "bg-emerald-600",
        className,
      )}
    />
  );
}

function TriggerIcon({ kind }: { kind: TaskTriggerKind }) {
  return kind === "drive_watch" ? (
    <FolderTree className="size-3.5 text-muted-foreground" />
  ) : (
    <Clock className="size-3.5 text-muted-foreground" />
  );
}

function statusLabel(status: TaskStatus): string {
  return TASK_COLUMNS.find((column) => column.id === status)?.label ?? status;
}

function triggerLabelKey(kind: TaskTriggerKind): string {
  return kind === "drive_watch" ? "Drive watch" : "Schedule";
}
