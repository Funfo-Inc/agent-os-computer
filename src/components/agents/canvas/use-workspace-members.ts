"use client";

import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import { useActiveWorkspace } from "@/components/settings/use-active-workspace";
import { membersKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

export type WorkspaceMember = {
  userId: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
  role: "owner" | "admin" | "member" | string;
  joinedAt: string | null;
};

type MembersResponse = { members: WorkspaceMember[]; callerUserId: string };

/**
 * Workspace member roster + the caller's id, over the existing
 * `/api/admin/tenants/[tenantId]/members` endpoint (members may read it). Used by
 * the org chart to group agents under their human owner.
 */
export function useWorkspaceMembers(): {
  members: WorkspaceMember[];
  callerUserId: string | null;
  loading: boolean;
  error: string | null;
  refetch: () => void;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const { activeId, loading: workspaceLoading } = useActiveWorkspace();

  const query = useQuery({
    queryKey: membersKeys.roster(activeId),
    enabled: Boolean(activeId),
    queryFn: ({ signal }) =>
      fetchJson<MembersResponse>(`/api/admin/tenants/${activeId}/members`, { signal }),
  });
  const { refetch } = query;

  // `isPending` (not `isLoading`): the query is disabled until `activeId`
  // resolves, and a disabled query is never `isLoading` — reporting false there
  // lets callers render "no members" before the roster was ever fetched. Still
  // report not-loading when there is genuinely no workspace to fetch for.
  const loading = query.isPending && (workspaceLoading || Boolean(activeId));

  return React.useMemo(
    () => ({
      members: query.data?.members ?? [],
      callerUserId: query.data?.callerUserId ?? null,
      loading,
      error: query.error instanceof Error ? query.error.message : null,
      refetch: () => void refetch(),
    }),
    [query.data, query.error, refetch, loading],
  );
}
