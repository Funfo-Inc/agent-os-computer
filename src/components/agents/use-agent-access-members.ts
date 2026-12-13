"use client";

import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { agentsKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

export type AgentAccessMember = {
  userId: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
  role: string;
};

export function agentAccessMemberLabel(member: AgentAccessMember): string {
  return member.name || member.email || member.userId.slice(0, 8);
}

/**
 * Workspace member roster used to resolve an agent's `ownerUserId` to a human
 * name. Any member can read it, but it costs one auth lookup per member
 * server-side — so callers gate it on `enabled` (e.g. only while the command
 * palette is open) and render fine before it lands.
 */
export function useAgentAccessMembers(enabled = true): {
  byId: Map<string, AgentAccessMember>;
  callerUserId: string | null;
  loading: boolean;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  const query = useQuery({
    queryKey: agentsKeys.accessMembers(workspaceSlug),
    enabled: enabled && Boolean(workspaceSlug),
    // The roster changes only when someone joins/leaves — no need to re-fetch
    // it every time the palette re-opens.
    staleTime: 5 * 60_000,
    queryFn: ({ signal }) =>
      fetchJson<{ members?: AgentAccessMember[]; callerUserId?: string }>(
        "/api/agents/access/members",
        { signal },
      ),
  });
  const byId = React.useMemo(
    () => new Map((query.data?.members ?? []).map((m) => [m.userId, m])),
    [query.data?.members],
  );
  return { byId, callerUserId: query.data?.callerUserId ?? null, loading: query.isLoading };
}
