"use client";

import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

/** What an agent is doing right now, when it's doing anything. */
export type AgentActiveRunStatus = "running" | "queued" | "waiting_approval";
export type AgentActivityState = "loading" | "ready" | "unavailable";

type ActiveRunsResponse = {
  agents: Record<string, AgentActiveRunStatus>;
};

/**
 * Same cadence as the chat sidebar's "thread is active" dot
 * (`CHAT_SESSIONS_POLL_INTERVAL_MS`). The two dots answer the same question in
 * different places, so drifting cadences would let them disagree on screen.
 */
const POLL_INTERVAL_MS = 10_000;

/**
 * Which agents are busy right now, by slug, from `GET /api/agents/active-runs`.
 * Drives the live dot on the org chart's agent cards.
 *
 * Activity never gates the chart's first paint: it does not affect layout.
 * The summary uses `state` to distinguish zero running agents from an initial
 * load or failed poll; individual cards can continue using the cached map.
 */
export function useAgentActiveRuns({
  enabled = true,
}: {
  /**
   * Off for hosts that only sometimes show the dot (the sidebar panel, which
   * lists agents in the HQ module alone). Each poll reconciles live rows
   * against the runtime, so an unwatched list shouldn't pay for it. Cached
   * data still reads back while disabled, so a re-enabled host paints
   * immediately and the shared query key keeps one poll for all hosts.
   */
  enabled?: boolean;
} = {}): {
  bySlug: Record<string, AgentActiveRunStatus>;
  state: AgentActivityState;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();

  const query = useQuery({
    queryKey: ["agent-active-runs", workspaceSlug],
    enabled: enabled && Boolean(workspaceSlug),
    queryFn: ({ signal }) =>
      fetchJson<ActiveRunsResponse>("/api/agents/active-runs", { signal }),
    refetchInterval: POLL_INTERVAL_MS,
    // The default 30 s `staleTime` would make the poll a no-op for two of every
    // three ticks; this data is only useful fresh.
    staleTime: 0,
  });

  const agents = query.data?.agents;
  const bySlug = React.useMemo(() => agents ?? {}, [agents]);
  const state: AgentActivityState = query.isError || query.fetchStatus === "paused"
    ? "unavailable"
    : query.isPending ? "loading" : "ready";

  return React.useMemo(() => ({ bySlug, state }), [bySlug, state]);
}
