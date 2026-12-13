"use client";

import { useQuery } from "@tanstack/react-query";
import type { WorkspaceFileResponse } from "@/components/shell/types";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { workspacePreviewKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

export function workspaceFilePath(agentSlug: string, path: string) {
  return `/api/workspace/file?agent=${encodeURIComponent(agentSlug)}&path=${encodeURIComponent(path)}`;
}

/** The inline card and the file viewer share the same authenticated read. */
export function useWorkspaceFileMetadata(
  agentSlug: string,
  path: string,
  { enabled = true, relay = false } = {},
) {
  const workspaceSlug = useWorkspaceSlug();
  const fetchJson = useWorkspaceJsonFetcher();
  const url = workspaceFilePath(agentSlug, path);
  return useQuery({
    queryKey: workspacePreviewKeys.file(`${agentSlug}:${path}${relay ? ":relay" : ""}`, workspaceSlug),
    enabled: enabled && Boolean(agentSlug && path),
    queryFn: ({ signal }) => fetchJson<WorkspaceFileResponse>(relay ? `${url}&relay=1` : url, { signal }),
  });
}
