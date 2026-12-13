"use client";

import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

type GrantsResponse = { grants: Record<string, string[]> };

/**
 * Members a private agent is explicitly shared with, by agent slug, from
 * `GET /api/agents/access/grants`. The org chart pairs this with the usage
 * signal: a grant earns a borrowed card in the grantee's lane immediately,
 * before they have ever run the agent.
 *
 * `bySlug` is `{}` until it loads; `loading` matters to the chart, where a late
 * arrival would re-flow the tree rather than just pop a badge in.
 */
export function useAgentGrants(): {
  bySlug: Record<string, string[]>;
  loading: boolean;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();

  const query = useQuery({
    queryKey: ["agent-access-grants", workspaceSlug],
    enabled: Boolean(workspaceSlug),
    queryFn: ({ signal }) => fetchJson<GrantsResponse>("/api/agents/access/grants", { signal }),
  });

  const bySlug = query.data?.grants;
  // `isPending` (not `isLoading`): a query disabled until the workspace slug
  // resolves is never `isLoading`, and reporting not-loading there would let
  // the chart treat "never fetched" as "nothing is shared".
  const loading = query.isPending && Boolean(workspaceSlug);

  return React.useMemo(() => ({ bySlug: bySlug ?? {}, loading }), [bySlug, loading]);
}
