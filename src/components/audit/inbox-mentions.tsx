"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, AtSign, CircleCheck } from "lucide-react";
import * as React from "react";

import type { TaskAssigneeMember, TaskStatus, TaskTicket } from "@/components/shell/types";
import { WorkspacePage } from "@/components/shell/page-layout";
import { TaskTicketCard } from "@/components/tasks/task-list";
import { useTaskOptions } from "@/components/tasks/task-hooks";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { tasksKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";
import { tasksCanonicalPath, updateShellUrl } from "@/components/shell/navigation";

/**
 * Tickets where the current user is an explicit collaborator (mentioned via
 * the "@" picker) or the primary user assignee. Reuses the same `/api/tasks`
 * cache as the task board, so navigating between surfaces stays a cache hit.
 */
export function useMentionedTickets(): {
  tickets: TaskTicket[];
  loading: boolean;
  error: string | null;
  refresh: () => void;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  const { callerUserId, loading: optionsLoading, refresh: refreshOptions } = useTaskOptions();
  const tasksQuery = useQuery({
    queryKey: tasksKeys.list(workspaceSlug),
    queryFn: ({ signal }) => fetchJson<{ tickets?: TaskTicket[] }>("/api/tasks", { signal }),
  });
  const tickets = React.useMemo(() => {
    if (!callerUserId) return [];
    return (tasksQuery.data?.tickets ?? []).filter((ticket) =>
      ticket.assignee_user_id === callerUserId ||
      ticket.assignees?.some(
        (assignee) =>
          assignee.assignee_type === "user" && assignee.user_id === callerUserId,
      ),
    );
  }, [callerUserId, tasksQuery.data?.tickets]);
  const refresh = React.useCallback(() => {
    void refreshOptions();
    void tasksQuery.refetch();
  }, [refreshOptions, tasksQuery]);
  return {
    tickets,
    loading: optionsLoading || tasksQuery.isLoading,
    error: tasksQuery.error instanceof Error ? tasksQuery.error.message : null,
    refresh,
  };
}

export function InboxMentions() {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const { members } = useTaskOptions();
  const memberById = React.useMemo(() => {
    const map = new Map<string, TaskAssigneeMember>();
    for (const member of members) map.set(member.userId, member);
    return map;
  }, [members]);
  const {
    tickets: mentionedTickets,
    loading,
    error,
    refresh,
  } = useMentionedTickets();

  const openTicket = React.useCallback(
    (ticketId: string) => {
      updateShellUrl(`${tasksCanonicalPath(workspaceSlug)}/${encodeURIComponent(ticketId)}`);
    },
    [workspaceSlug],
  );

  const moveTicket = React.useCallback(
    async (ticketId: string, status: TaskStatus) => {
      try {
        const res = await apiFetch(`/api/tasks/${encodeURIComponent(ticketId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status }),
        });
        if (!res.ok) {
          console.error("[inbox] failed to move mentioned task", res.status);
          return;
        }
        await queryClient.invalidateQueries({ queryKey: tasksKeys.list(workspaceSlug) });
      } catch (err) {
        console.error("[inbox] failed to move mentioned task", err);
      }
    },
    [apiFetch, queryClient, workspaceSlug],
  );

  let content: React.ReactNode;
  if (loading) {
    content = (
      <div className="grid gap-3 p-3 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, index) => (
          <Skeleton key={index} className="h-36 rounded-lg" />
        ))}
      </div>
    );
  } else if (error) {
    content = (
      <div className="flex flex-col items-center gap-3 px-3 py-16 text-center">
        <AlertTriangle className="size-6 text-amber-500" />
        <div>
          <p className="text-sm font-medium">{t("Couldn't load mentioned tasks")}</p>
          <p className="mt-1 max-w-sm text-xs text-muted-foreground">{error}</p>
        </div>
        <Button size="sm" variant="outline" onClick={refresh}>
          {t("Try again")}
        </Button>
      </div>
    );
  } else if (mentionedTickets.length === 0) {
    content = (
      <div className="flex flex-col items-center gap-2 px-3 py-16 text-center">
        <CircleCheck className="size-6 text-emerald-500" />
        <p className="text-sm font-medium">{t("No mentioned tasks")}</p>
        <p className="max-w-sm text-xs text-muted-foreground">
          {t("Tasks where someone @mentions you will appear here.")}
        </p>
      </div>
    );
  } else {
    content = (
      <div className="grid gap-3 p-3 sm:grid-cols-2 xl:grid-cols-3">
        {mentionedTickets.map((ticket) => (
          <TaskTicketCard
            key={ticket.id}
            ticket={ticket}
            memberById={memberById}
            onOpen={() => openTicket(ticket.id)}
            onMove={(status) => void moveTicket(ticket.id, status)}
          />
        ))}
      </div>
    );
  }

  return (
    <WorkspacePage
      title="Mentions"
      subtitle="Tasks you've been mentioned on"
      action={
        <Button size="sm" variant="outline" className="gap-1.5" onClick={refresh}>
          <AtSign className="size-3.5" />
          {t("Refresh")}
        </Button>
      }
    >
      <section className="overflow-hidden rounded-lg border bg-card">{content}</section>
    </WorkspacePage>
  );
}
