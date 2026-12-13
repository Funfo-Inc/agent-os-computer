"use client";

import { useQuery } from "@tanstack/react-query";

import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

type AgentUnreadResponse = {
  agents: Record<string, number>;
  threads: Record<string, string[]>;
};

/** Same cadence as the busy dot beside it (`useAgentActiveRuns`) and the
 * thread rows' own unread poll — one answer, one clock, everywhere it shows. */
const POLL_INTERVAL_MS = 10_000;

/** The query key, exported so marking a thread read can refresh the badge
 * at once instead of waiting out a poll tick. */
export function agentUnreadQueryKey(workspaceSlug: string | null) {
  return ["agent-unread", workspaceSlug] as const;
}

const NONE: Record<string, number> = {};
const NO_THREADS: Record<string, string[]> = {};

/**
 * Unread replies per agent, by slug, from `GET /api/agents/unread` — the
 * badge on the sidebar's Agent Members rows. Like `useAgentActiveRuns` it has
 * no loading flag: the rows are already placed, and a badge arriving a beat
 * late costs nothing.
 */
export function useAgentUnread({
  enabled = true,
}: {
  /** Off for hosts that don't list agents (only the HQ module does), so an
   * unwatched list doesn't pay for the poll. */
  enabled?: boolean;
} = {}) {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  const query = useQuery({
    queryKey: agentUnreadQueryKey(workspaceSlug),
    enabled: enabled && Boolean(workspaceSlug),
    queryFn: ({ signal }) => fetchJson<AgentUnreadResponse>("/api/agents/unread", { signal }),
    refetchInterval: POLL_INTERVAL_MS,
    staleTime: 0,
  });
  return { bySlug: query.data?.agents ?? NONE, threads: query.data?.threads ?? NO_THREADS };
}
