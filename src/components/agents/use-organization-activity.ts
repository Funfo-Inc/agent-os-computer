"use client";

import { useQuery } from "@tanstack/react-query";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";
import type { AgentActivitySummary } from "@/lib/agents/organization-activity";
import type { AgentActivityState } from "./canvas/use-agent-active-runs";

const EMPTY: Record<string, AgentActivitySummary> = {};

export function useOrganizationActivity(enabled: boolean) {
  const fetchJson = useWorkspaceJsonFetcher();
  const slug = useWorkspaceSlug();
  const query = useQuery({
    queryKey: ["agent-organization-activity", slug],
    queryFn: ({ signal }) => fetchJson<{ agents: Record<string, AgentActivitySummary> }>("/api/agents/activity-summary", { signal }),
    enabled: enabled && Boolean(slug),
    refetchInterval: 30_000,
    staleTime: 10_000,
  });
  const state: AgentActivityState = query.isError || query.fetchStatus === "paused"
    ? "unavailable" : query.isPending ? "loading" : "ready";
  return { bySlug: query.data?.agents ?? EMPTY, state };
}
