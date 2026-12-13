"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { TaskFolderNode, TaskOptions, TaskProject } from "@/components/shell/types";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { tasksKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

export function useTaskOptions(): TaskOptions & { loading: boolean; refresh: () => Promise<void> } {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  const query = useQuery({
    queryKey: tasksKeys.options(workspaceSlug),
    queryFn: ({ signal }) => fetchJson<TaskOptions>("/api/tasks/options", { signal }),
  });
  const refresh = React.useCallback(async () => {
    await query.refetch();
  }, [query]);
  return {
    members: query.data?.members ?? [],
    callerUserId: query.data?.callerUserId ?? null,
    loading: query.isLoading,
    refresh,
  };
}

export function useFolderTree(): {
  folders: TaskFolderNode[];
  loading: boolean;
  refresh: () => Promise<void>;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  const query = useQuery({
    queryKey: tasksKeys.folderTree(workspaceSlug),
    queryFn: ({ signal }) =>
      fetchJson<{ folders?: TaskFolderNode[] }>("/api/tasks/folder-tree", { signal }),
  });
  const refresh = React.useCallback(async () => {
    await query.refetch();
  }, [query]);
  return { folders: query.data?.folders ?? [], loading: query.isLoading, refresh };
}

export type TaskProjectDraft = {
  name: string;
  description?: string | null;
  color?: string | null;
  icon?: string | null;
};

export type TaskProjectPatch = Partial<TaskProjectDraft> & {
  archived?: boolean;
  archived_at?: string | null;
};

export function useTaskProjects(): {
  projects: TaskProject[];
  loading: boolean;
  refresh: () => Promise<void>;
  createProject: (draft: TaskProjectDraft) => Promise<TaskProject>;
  updateProject: (projectId: string, patch: TaskProjectPatch) => Promise<TaskProject>;
  deleteProject: (projectId: string) => Promise<void>;
  creating: boolean;
  updating: boolean;
  deleting: boolean;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const workspaceSlug = useWorkspaceSlug();
  const query = useQuery({
    queryKey: tasksKeys.projects(workspaceSlug),
    queryFn: ({ signal }) =>
      fetchJson<{ projects?: TaskProject[] }>("/api/tasks/projects", { signal }),
  });

  const invalidate = React.useCallback(
    async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: tasksKeys.projects(workspaceSlug) }),
        queryClient.invalidateQueries({ queryKey: tasksKeys.all }),
      ]);
    },
    [queryClient, workspaceSlug],
  );

  const createMutation = useMutation({
    mutationFn: async (draft: TaskProjectDraft) => {
      const res = await apiFetch("/api/tasks/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `create failed ${res.status}`);
      }
      const body = (await res.json()) as { project?: TaskProject };
      if (!body.project) throw new Error("missing project");
      return body.project;
    },
    onSuccess: invalidate,
  });

  const updateMutation = useMutation({
    mutationFn: async ({ projectId, patch }: { projectId: string; patch: TaskProjectPatch }) => {
      const res = await apiFetch(`/api/tasks/projects/${encodeURIComponent(projectId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `update failed ${res.status}`);
      }
      const body = (await res.json()) as { project?: TaskProject };
      if (!body.project) throw new Error("missing project");
      return body.project;
    },
    onSuccess: invalidate,
  });

  const deleteMutation = useMutation({
    mutationFn: async (projectId: string) => {
      const res = await apiFetch(`/api/tasks/projects/${encodeURIComponent(projectId)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `delete failed ${res.status}`);
      }
    },
    onSuccess: invalidate,
  });

  const refresh = React.useCallback(async () => {
    await query.refetch();
  }, [query]);

  return {
    projects: query.data?.projects ?? [],
    loading: query.isLoading,
    refresh,
    createProject: createMutation.mutateAsync,
    updateProject: (projectId, patch) => updateMutation.mutateAsync({ projectId, patch }),
    deleteProject: deleteMutation.mutateAsync,
    creating: createMutation.isPending,
    updating: updateMutation.isPending,
    deleting: deleteMutation.isPending,
  };
}
