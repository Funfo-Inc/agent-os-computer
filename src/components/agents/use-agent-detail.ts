"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import type { Agent, AgentDetailResponse, RuntimeAgentRow } from "@/components/shell/types";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { agentsKeys } from "@/lib/query/keys";
import { WorkspaceFetchError, useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

/**
 * One agent's full row (`GET /api/agents/[agentId]`). The default agent list
 * is slim — no `instructions`, `systemPrompt`, `communicationRules`,
 * `profile_html` — so the surfaces that show those read them here, one agent
 * at a time, instead of every list read carrying every agent's prompt.
 *
 * Refetches on `agent-os:agent-saved`, the event every save path dispatches, so
 * an edit shows up here as soon as it shows up in the list.
 */
export function useAgentDetail(agentSlug: string | null | undefined): {
  agent: RuntimeAgentRow | null;
  /** The first read is in flight — nothing to show yet. */
  loading: boolean;
  error: string | null;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const queryClient = useQueryClient();
  const workspaceSlug = useWorkspaceSlug();
  const slug = agentSlug ?? "";
  const query = useQuery({
    queryKey: agentsKeys.detail(slug),
    enabled: Boolean(slug && workspaceSlug),
    queryFn: ({ signal }) =>
      fetchJson<AgentDetailResponse>(`/api/agents/${encodeURIComponent(slug)}`, { signal }),
    // A deleted or inaccessible agent is a settled answer, not a retry case.
    retry: (count, error) =>
      !(error instanceof WorkspaceFetchError && [401, 403, 404].includes(error.status)) && count < 2,
  });

  React.useEffect(() => {
    if (!slug) return;
    const onSaved = () => void queryClient.invalidateQueries({ queryKey: agentsKeys.detail(slug) });
    window.addEventListener("agent-os:agent-saved", onSaved);
    return () => window.removeEventListener("agent-os:agent-saved", onSaved);
  }, [queryClient, slug]);

  return {
    agent: query.data?.agent ?? null,
    loading: Boolean(slug) && query.isPending,
    error: query.error instanceof Error ? query.error.message : null,
  };
}

/**
 * The fleet-shaped agent with the full row's prompt text and profile card
 * laid over it. Until the detail arrives the heavy fields stay `undefined`,
 * so a tab can tell "not loaded yet" from "empty".
 */
export function withAgentDetail(agent: Agent, detail: RuntimeAgentRow | null): Agent {
  if (!detail || detail.slug !== agent.id) return agent;
  return {
    ...agent,
    profileHtml: detail.profile_html ?? null,
    instructions: detail.instructions ?? "",
    communicationRules: detail.communicationRules ?? null,
    systemPrompt: detail.systemPrompt ?? null,
  };
}
