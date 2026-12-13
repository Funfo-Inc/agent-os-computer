"use client";

import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

type RecentUsersResponse = {
  windowDays: number;
  agents: Record<string, { userIds: string[] }>;
};

/**
 * Distinct member user ids that recently ran each agent (7-day window), from
 * `GET /api/agents/recent-users`. Drives the adoption avatar stack on shared
 * agents AND which lanes get a borrowed (dotted) card on the org chart.
 *
 * `bySlug` is `{}` until it loads, so callers can render without it; `loading`
 * is there for the org chart, where a late arrival would re-flow the tree
 * rather than just pop an avatar in.
 */
export function useAgentRecentUsers(): {
  bySlug: Record<string, string[]>;
  loading: boolean;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();

  const query = useQuery({
    queryKey: ["agent-recent-users", workspaceSlug],
    enabled: Boolean(workspaceSlug),
    queryFn: ({ signal }) =>
      fetchJson<RecentUsersResponse>("/api/agents/recent-users", { signal }),
  });

  const agents = query.data?.agents;
  const bySlug = React.useMemo(() => {
    if (!agents) return {};
    return Object.fromEntries(
      Object.entries(agents).map(([slug, v]) => [slug, v.userIds]),
    );
  }, [agents]);

  // `isPending` (not `isLoading`): the query is disabled until the workspace
  // slug resolves, and a disabled query is never `isLoading` — reporting false
  // there would let a caller treat "never fetched" as "nobody uses anything".
  const loading = query.isPending && Boolean(workspaceSlug);

  return React.useMemo(() => ({ bySlug, loading }), [bySlug, loading]);
}
