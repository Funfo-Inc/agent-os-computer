"use client";

import { useQuery } from "@tanstack/react-query";

import { buildModuleUrl } from "@/components/shell/navigation";
import type { TaskTicket } from "@/components/shell/types";
import { primaryAgentId, taskAssigneeSelectionFromTicket } from "@/components/tasks/assignees";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { tasksKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

/** Shared by the detail and shell breadcrumb. A task an agent runs
 * (`isAgentTask`) lives under that agent's Tasks tab; any other task is a
 * ticket between people, listed at /hq/tasks. */
export function useTaskDetail(ticketId: string | null) {
  const workspaceSlug = useWorkspaceSlug();
  const fetchJson = useWorkspaceJsonFetcher();
  const query = useQuery({
    queryKey: tasksKeys.list(workspaceSlug),
    queryFn: ({ signal }) => fetchJson<{ tickets?: TaskTicket[] }>("/api/tasks", { signal }),
    enabled: Boolean(ticketId),
    refetchInterval: (state) =>
      state.state.data?.tickets?.find((entry) => entry.id === ticketId)?.run_status === "running"
        ? 3000
        : false,
  });
  const ticket = query.data?.tickets?.find((entry) => entry.id === ticketId) ?? null;
  const agentId = ticket ? primaryAgentId(taskAssigneeSelectionFromTicket(ticket)) : null;
  const agent = ticket?.assignees?.find((entry) => entry.agent_id === agentId)?.agent
    ?? (ticket?.assignee_agent?.id === agentId ? ticket.assignee_agent : null);
  const isAgentTask = Boolean(ticket && agentId);
  const agentChatHref = agent?.slug
    ? `${buildModuleUrl(workspaceSlug, "chat", "Direct messages")}?${new URLSearchParams({ agent: agent.slug })}`
    : null;
  const agentTasksHref = agentChatHref ? `${agentChatHref}&panel=tasks` : null;

  return { query, ticket, agent, isAgentTask, agentChatHref, agentTasksHref };
}
