"use client";

import { useQuery } from "@tanstack/react-query";

import type { AgentLinks } from "@/lib/agents/agent-links";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

type LinksResponse = { agents: Record<string, AgentLinks> };

const EMPTY: Record<string, AgentLinks> = {};

/**
 * The channels and connections of each agent, by slug, from
 * `GET /api/agents/links`. Drawn as small logos on the org chart's cards; the
 * cards render without them until they load, and a failed load leaves them
 * off rather than showing an error on every card.
 */
export function useAgentLinks(): Record<string, AgentLinks> {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  const query = useQuery({
    queryKey: ["agent-links", workspaceSlug],
    enabled: Boolean(workspaceSlug),
    // Connecting a channel happens on another page; coming back refetches.
    staleTime: 30_000,
    queryFn: ({ signal }) => fetchJson<LinksResponse>("/api/agents/links", { signal }),
  });
  return query.data?.agents ?? EMPTY;
}
