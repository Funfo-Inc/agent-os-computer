"use client";

import * as React from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";

import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { INTRO_PAGE_PATH } from "@/lib/projects/intro-page";
import { chatKeys, projectsKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher, WorkspaceFetchError } from "@/lib/query/use-workspace-query";
import { useT } from "@/lib/i18n";

import type {
  CollectionColumn,
  DbQueryResult,
  DbRow,
  DbTable,
  ProjectAssetItem,
  ProjectAssetList,
  ProjectGraph,
  ProjectDetail,
  ProjectMember,
  ProjectPage,
  ProjectSearchResponse,
  ProjectSummary,
  ProjectTree,
  WriteResult,
} from "./types";

/** A save lost the last-write-wins race (§7.2). The editor routes this to the
 * conflict banner rather than a generic error toast. */
export class ProjectWriteConflict extends Error {
  constructor(readonly currentHash: string | null) {
    super("This page changed while you were editing.");
    this.name = "ProjectWriteConflict";
  }
}

/** Encode an OKF path (may contain `/`) for a `[...path]` route segment. */
function encodePath(path: string): string {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

/** Projects list (Supabase-backed — works while the runtime sleeps). Callers
 * that only might need the list (e.g. the command palette) pass `enabled` to
 * defer the fetch until it's actually shown. */
export function useProjects(enabled = true): {
  projects: ProjectSummary[];
  loading: boolean;
  error: boolean;
  refresh: () => Promise<void>;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  const query = useQuery({
    queryKey: projectsKeys.list(workspaceSlug),
    enabled,
    queryFn: ({ signal }) => fetchJson<{ projects?: ProjectSummary[] }>("/api/projects", { signal }),
  });
  const refresh = React.useCallback(async () => {
    await query.refetch();
  }, [query]);
  return { projects: query.data?.projects ?? [], loading: query.isLoading, error: query.isError, refresh };
}

/**
 * Resolve a project id → display name via the (cached) projects list. Lazy: no
 * request until a non-null id is passed, so surfaces that merely MIGHT show a
 * project (e.g. chat citation chips) cost nothing on project-free threads.
 */
export function useProjectNameById(projectId: string | null): string | null {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  const query = useQuery({
    queryKey: projectsKeys.list(workspaceSlug),
    queryFn: ({ signal }) => fetchJson<{ projects?: ProjectSummary[] }>("/api/projects", { signal }),
    enabled: Boolean(projectId),
  });
  if (!projectId) return null;
  return query.data?.projects?.find((p) => p.id === projectId)?.name ?? null;
}

/**
 * One project's metadata + the caller's capabilities (Supabase-backed).
 *
 * `denied` is the load-bearing bit: `/api/projects/:id` answers 403 (not a
 * member) and 404 (no such project in this tenant) for exactly the cases where
 * there is nothing to show, and the surfaces around this hook must render a
 * closed door rather than an empty project — a shell that renders anyway looks
 * to the user like access they were never given.
 */
export function useProject(projectId: string | null): {
  detail: ProjectDetail | null;
  loading: boolean;
  denied: boolean;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const query = useQuery({
    queryKey: projectsKeys.detail(projectId ?? ""),
    queryFn: ({ signal }) => fetchJson<ProjectDetail>(`/api/projects/${projectId}`, { signal }),
    enabled: Boolean(projectId),
    // A permission verdict doesn't change by asking again.
    retry: (_count, error) => !isAccessDenied(error),
  });
  return {
    detail: query.data ?? null,
    loading: query.isLoading,
    denied: isAccessDenied(query.error),
  };
}

/** A 403/404 from a workspace route: the caller may not see this thing. */
function isAccessDenied(error: unknown): boolean {
  return (
    error instanceof WorkspaceFetchError && (error.status === 403 || error.status === 404)
  );
}

type RuntimeQueryOptions = { enabled?: boolean   /** Re-read on this interval while the tab is focused — the open view's
   * fallback for an agent writing from somewhere the reader can't see.
   * Omit for one-shot reads (pickers, breadcrumbs). */
  pollMs?: number;
};

/** Normalize a TanStack query error to a display string (or null). */
function errorText(error: unknown): string | null {
  if (!error) return null;
  return error instanceof Error ? error.message : String(error);
}

/** The Page/Table tree (runtime-backed — gate on `enabled` while waking). */
export function useProjectTree(
  projectId: string | null,
  options: RuntimeQueryOptions = {},
): { tree: ProjectTree | null; loading: boolean; error: string | null; retry: () => void } {
  const fetchJson = useWorkspaceJsonFetcher();
  const query = useQuery({
    queryKey: projectsKeys.tree(projectId ?? ""),
    queryFn: ({ signal }) => fetchJson<ProjectTree>(`/api/projects/${projectId}/tree`, { signal }),
    enabled: Boolean(projectId) && options.enabled !== false,
  });
  const retry = React.useCallback(() => void query.refetch(), [query]);
  return {
    tree: query.data ?? null,
    loading: query.isLoading,
    error: errorText(query.error),
    retry,
  };
}

/** One Page or Table row with its link neighborhood (runtime-backed). */
export function useProjectPage(
  projectId: string | null,
  path: string | null,
  options: RuntimeQueryOptions = {},
): {
  page: ProjectPage | null;
  loading: boolean;
  error: string | null;
  refetch: () => Promise<ProjectPage | null>;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const query = useQuery({
    queryKey: projectsKeys.page(projectId ?? "", path ?? ""),
    queryFn: ({ signal }) =>
      fetchJson<ProjectPage>(`/api/projects/${projectId}/pages/${encodePath(path ?? "")}`, { signal }),
    enabled: Boolean(projectId) && Boolean(path) && options.enabled !== false,
    refetchInterval: options.pollMs,
  });
  const refetch = React.useCallback(async () => {
    const result = await query.refetch();
    return result.data ?? null;
  }, [query]);
  return {
    page: query.data ?? null,
    loading: query.isLoading,
    error: errorText(query.error),
    refetch,
  };
}

/** Project members (people + agents). Supabase-backed. */
export function useProjectMembers(projectId: string | null): {
  members: ProjectMember[];
  loading: boolean;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const query = useQuery({
    queryKey: projectsKeys.members(projectId ?? ""),
    queryFn: ({ signal }) =>
      fetchJson<{ members?: ProjectMember[] }>(`/api/projects/${projectId}/members`, { signal }),
    enabled: Boolean(projectId),
  });
  return { members: query.data?.members ?? [], loading: query.isLoading };
}

/** In-project search (runtime-backed keyword search). Enabled only for a
 * non-empty query. */
export function useProjectSearch(
  projectId: string | null,
  q: string,
  options: RuntimeQueryOptions & { kind?: string } = {},
): { results: ProjectSearchResponse | null; loading: boolean; error: string | null } {
  const fetchJson = useWorkspaceJsonFetcher();
  const trimmed = q.trim();
  const query = useQuery({
    queryKey: [...projectsKeys.search(projectId ?? "", trimmed), options.kind ?? "All"],
    queryFn: ({ signal }) =>
      fetchJson<ProjectSearchResponse>(
        `/api/projects/${projectId}/search?q=${encodeURIComponent(trimmed)}&kind=${encodeURIComponent(options.kind ?? "All")}`,
        { signal },
      ),
    enabled: Boolean(projectId) && trimmed.length > 0 && options.enabled !== false,
  });
  return { results: query.data ?? null, loading: query.isLoading, error: errorText(query.error) };
}

/** Create a project (used by the "New project" dialog). */
export function useCreateProject(): {
  createProject: (draft: { name: string; description?: string | null; icon?: string | null }) => Promise<ProjectSummary>;
  creating: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const workspaceSlug = useWorkspaceSlug();
  const mutation = useMutation({
    mutationFn: async (draft: { name: string; description?: string | null; icon?: string | null }) => {
      const res = await apiFetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `create failed ${res.status}`);
      }
      const body = (await res.json()) as { project?: ProjectSummary };
      if (!body.project) throw new Error("missing project");
      return body.project;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: projectsKeys.list(workspaceSlug) }),
  });
  return { createProject: mutation.mutateAsync, creating: mutation.isPending };
}

/** Patch project metadata — name/description/icon, and `archived` to archive
 * (true) or restore (false). Owner / tenant-admin only (the route enforces). */
export function useUpdateProject(projectId: string): {
  updateProject: (patch: {
    name?: string;
    description?: string | null;
    icon?: string | null;
    archived?: boolean;
  }) => Promise<void>;
  updating: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const workspaceSlug = useWorkspaceSlug();
  const mutation = useMutation({
    mutationFn: async (patch: {
      name?: string;
      description?: string | null;
      icon?: string | null;
      archived?: boolean;
    }) => {
      const res = await apiFetch(`/api/projects/${projectId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        throw new Error((await res.text().catch(() => "")) || `update failed ${res.status}`);
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: projectsKeys.detail(projectId) });
      void queryClient.invalidateQueries({ queryKey: projectsKeys.list(workspaceSlug) });
    },
  });
  return { updateProject: mutation.mutateAsync, updating: mutation.isPending };
}

/**
 * Permanently delete a Project and everything in it — pages, tables, assets,
 * topics, comments, publications. Owner / tenant-admin only (the route
 * enforces, and it purges the runtime's half before dropping the row). The
 * caller navigates away on success; this just clears the caches.
 */
export function useDeleteProject(projectId: string): {
  deleteProject: () => Promise<void>;
  deleting: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const workspaceSlug = useWorkspaceSlug();
  const mutation = useMutation({
    mutationFn: async () => {
      const res = await apiFetch(`/api/projects/${projectId}`, { method: "DELETE" });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(parseErrorBody(text) || `delete failed ${res.status}`);
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: projectsKeys.list(workspaceSlug) });
      queryClient.removeQueries({ queryKey: projectsKeys.detail(projectId) });
    },
  });
  return { deleteProject: mutation.mutateAsync, deleting: mutation.isPending };
}

/** Pull the `error` field out of a JSON error body, else the raw text. */
function parseErrorBody(text: string): string {
  try {
    const parsed = JSON.parse(text) as { error?: unknown };
    return typeof parsed.error === "string" ? parsed.error : text;
  } catch {
    return text;
  }
}

/** Save a Page (contributor+). Sends `expected_hash` for the LWW check; a 409
 * throws `ProjectWriteConflict` carrying the server's current hash. Pass
 * `expectedHash: undefined` to force an overwrite (conflict resolution). */
export function usePageSave(
  projectId: string,
  path: string,
): {
  save: (input: { frontmatter: Record<string, unknown>; body: string; expectedHash?: string | null }) => Promise<WriteResult>;
  saving: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (input: {
      frontmatter: Record<string, unknown>;
      body: string;
      expectedHash?: string | null;
    }) => {
      const res = await apiFetch(`/api/projects/${projectId}/pages/${encodePath(path)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          frontmatter: input.frontmatter,
          body: input.body,
          expected_hash: input.expectedHash,
        }),
      });
      if (res.status === 409) {
        const body = (await res.json().catch(() => ({}))) as { current_hash?: string | null };
        throw new ProjectWriteConflict(body.current_hash ?? null);
      }
      if (!res.ok) throw new Error((await res.text().catch(() => "")) || `save failed ${res.status}`);
      return (await res.json()) as WriteResult;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: projectsKeys.page(projectId, path) });
      void queryClient.invalidateQueries({ queryKey: projectsKeys.tree(projectId) });
      void queryClient.invalidateQueries({ queryKey: projectsKeys.historyAll(projectId) });
    },
  });
  return { save: mutation.mutateAsync, saving: mutation.isPending };
}

/** One published page's row (docs/public-pages.md). Mirrors the
 * `/api/projects/[id]/publications` response shape. */
export type PagePublicationRow = {
  id: string;
  project_id: string;
  path: string;
  public_id: string;
  created_at: string;
};

/** The project's publish state (Supabase-backed — works while the runtime
 * sleeps). One list query serves every page's publish control. */
export function usePagePublications(projectId: string | null): {
  publications: PagePublicationRow[];
  loading: boolean;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const query = useQuery({
    queryKey: projectsKeys.publications(projectId ?? ""),
    queryFn: ({ signal }) =>
      fetchJson<{ publications?: PagePublicationRow[] }>(
        `/api/projects/${projectId}/publications`,
        { signal },
      ),
    enabled: Boolean(projectId),
  });
  return { publications: query.data?.publications ?? [], loading: query.isLoading };
}

/** Publish / unpublish one page to the public internet (project manage only —
 * the server enforces; the UI only shows the control to managers). */
export function usePagePublish(
  projectId: string,
  path: string,
): {
  publish: () => Promise<PagePublicationRow>;
  unpublish: () => Promise<void>;
  pending: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const invalidate = () =>
    void queryClient.invalidateQueries({ queryKey: projectsKeys.publications(projectId) });
  const publishMutation = useMutation({
    mutationFn: async () => {
      const res = await apiFetch(`/api/projects/${projectId}/publications`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `publish failed ${res.status}`);
      }
      return ((await res.json()) as { publication: PagePublicationRow }).publication;
    },
    onSuccess: invalidate,
  });
  const unpublishMutation = useMutation({
    mutationFn: async () => {
      const res = await apiFetch(`/api/projects/${projectId}/publications`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `unpublish failed ${res.status}`);
      }
    },
    onSuccess: invalidate,
  });
  return {
    publish: publishMutation.mutateAsync,
    unpublish: async () => {
      await unpublishMutation.mutateAsync();
    },
    pending: publishMutation.isPending || unpublishMutation.isPending,
  };
}

/**
 * Derive an OKF filename slug from a page title. Unicode letters/digits are
 * kept (a Japanese title yields a Japanese filename — the bundle is UTF-8 and
 * search normalizes via NFKC), everything else collapses to `-`. Falls back to
 * a timestamp slug when nothing survives (e.g. an all-emoji title).
 */
function pageSlug(title: string): string {
  const cleaned = title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return cleaned || `page-${Date.now().toString(36)}`;
}

/** Create the project's intro page at its well-known path (`pages/intro.md`)
 * — the Overview tab's "Write the intro" action. Create-only via
 * `expected_hash: null`: losing a race (someone else — often an agent — wrote
 * the intro first) surfaces as `ProjectWriteConflict`, which the Overview
 * treats as "the intro now exists", not an error. */
export function useCreateIntroPage(projectId: string): {
  createIntro: (input: { title: string; body: string }) => Promise<WriteResult>;
  creating: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (input: { title: string; body: string }) => {
      const res = await apiFetch(
        `/api/projects/${projectId}/pages/${encodePath(INTRO_PAGE_PATH)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            frontmatter: { type: "Page", title: input.title },
            body: input.body,
            expected_hash: null,
          }),
        },
      );
      if (res.status === 409) {
        const body = (await res.json().catch(() => ({}))) as { current_hash?: string | null };
        throw new ProjectWriteConflict(body.current_hash ?? null);
      }
      if (!res.ok) throw new Error((await res.text().catch(() => "")) || `create failed ${res.status}`);
      return (await res.json()) as WriteResult;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: projectsKeys.tree(projectId) });
    },
  });
  return { createIntro: mutation.mutateAsync, creating: mutation.isPending };
}

/** Create a new Table: a top-level `<slug>/_schema.md` (projects.md §4.1 — a
 * directory with a `_schema.md` IS a collection). Create-only via
 * `expected_hash: null` on creation. Starts with a single `name` text
 * column; the row type is the title verbatim (agents/humans can refine the
 * schema later by editing `_schema.md`). Returns the collection dir slug. */
export function useCreateTable(projectId: string): {
  createTable: (input: { title: string }) => Promise<{ collection: string }>;
  creating: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (input: { title: string }) => {
      const title = input.title.trim();
      let slug = pageSlug(title);
      // Reserved bundle dirs (§4.1) can't become collections.
      if (slug === "pages" || slug === "assets") slug = `${slug}-table`;
      const path = `${slug}/_schema.md`;
      const res = await apiFetch(`/api/projects/${projectId}/pages/${encodePath(path)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          frontmatter: {
            type: "Collection",
            title,
            row_type: title,
            columns: [{ name: "name", type: "text" }],
          },
          body: "",
          expected_hash: null,
        }),
      });
      if (res.status === 409) {
        const body = (await res.json().catch(() => ({}))) as { current_hash?: string | null };
        throw new ProjectWriteConflict(body.current_hash ?? null);
      }
      if (!res.ok) throw new Error((await res.text().catch(() => "")) || `create failed ${res.status}`);
      await res.json();
      return { collection: slug };
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: projectsKeys.tree(projectId) });
    },
  });
  return { createTable: mutation.mutateAsync, creating: mutation.isPending };
}

/** The project's knowledge graph for the 3D graph view. The rows flag is part
 * of the query key, so toggling Row nodes caches both variants. */
export function useProjectGraph(
  projectId: string | null,
  options: RuntimeQueryOptions & { rows?: boolean } = {},
): { graph: ProjectGraph | null; loading: boolean; error: string | null; retry: () => void } {
  const fetchJson = useWorkspaceJsonFetcher();
  const rows = options.rows ?? false;
  const query = useQuery({
    queryKey: projectsKeys.graph(projectId ?? "", rows),
    queryFn: ({ signal }) =>
      fetchJson<ProjectGraph>(`/api/projects/${projectId}/graph${rows ? "?rows=1" : ""}`, {
        signal,
      }),
    enabled: Boolean(projectId) && options.enabled !== false,
  });
  const retry = React.useCallback(() => void query.refetch(), [query]);
  return {
    graph: query.data ?? null,
    loading: query.isLoading,
    error: errorText(query.error),
    retry,
  };
}

/** Rebuild the project's search/graph index from the bundle and tables DB
 * (manage-only). This is the repair path for ghost nodes: delete mirrors into
 * the index are best-effort on the runtime, so a failed cleanup leaves stale
 * docs until a reindex re-walks the sources of truth. */
export function useProjectReindex(projectId: string): {
  reindex: () => Promise<void>;
  reindexing: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async () => {
      const res = await apiFetch(`/api/projects/${projectId}/reindex`, { method: "POST" });
      if (!res.ok) {
        throw new Error((await res.text().catch(() => "")) || `reindex failed ${res.status}`);
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: projectsKeys.graphAll(projectId) });
      void queryClient.invalidateQueries({ queryKey: projectsKeys.searchAll(projectId) });
      void queryClient.invalidateQueries({ queryKey: projectsKeys.tree(projectId) });
    },
  });
  return { reindex: mutation.mutateAsync, reindexing: mutation.isPending };
}

// ---- Bundle assets (§4.3 — the Assets tab) ---------------------------------

/** The Project's asset listing (runtime-backed; a stale runtime image degrades
 * to an empty list control-plane-side, so the tab renders its empty state). */
export function useProjectAssets(
  projectId: string | null,
  options: RuntimeQueryOptions = {},
): {
  assets: ProjectAssetItem[];
  truncated: boolean;
  loading: boolean;
  error: string | null;
  retry: () => void;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const query = useQuery({
    queryKey: projectsKeys.assets(projectId ?? ""),
    queryFn: ({ signal }) =>
      fetchJson<ProjectAssetList>(`/api/projects/${projectId}/assets`, { signal }),
    enabled: Boolean(projectId) && options.enabled !== false,
  });
  const retry = React.useCallback(() => void query.refetch(), [query]);
  return {
    assets: query.data?.assets ?? [],
    truncated: query.data?.truncated ?? false,
    loading: query.isLoading,
    error: errorText(query.error),
    retry,
  };
}

/** Delete one asset (contributor+) — optimistic removal from the listing. */
export function useDeleteAsset(projectId: string): {
  deleteAsset: (path: string) => Promise<void>;
  deleting: boolean;
} {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const assetsKey = projectsKeys.assets(projectId);
  const mutation = useMutation({
    mutationFn: async (path: string) => {
      const res = await apiFetch(`/api/projects/${projectId}/assets/${encodePath(path)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        throw new Error((await res.text().catch(() => "")) || `delete failed ${res.status}`);
      }
    },
    onMutate: async (path) => {
      await queryClient.cancelQueries({ queryKey: assetsKey });
      const prev = queryClient.getQueryData<ProjectAssetList>(assetsKey);
      queryClient.setQueryData<ProjectAssetList>(assetsKey, (current) =>
        current
          ? { ...current, assets: current.assets.filter((asset) => asset.path !== path) }
          : current,
      );
      return { prev };
    },
    onError: (err, _path, context) => {
      if (context?.prev !== undefined) queryClient.setQueryData(assetsKey, context.prev);
      toast.error(err instanceof Error ? err.message : t("Failed to delete file."));
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: assetsKey });
    },
  });
  return { deleteAsset: mutation.mutateAsync, deleting: mutation.isPending };
}

// ---- Database Tables (SQLite-backed structured data) -----------------------

/** All of a Project's database Tables (with `row_count`) — the Tables overview. */
export function useDbTables(
  projectId: string | null,
  options: RuntimeQueryOptions = {},
): { tables: DbTable[]; loading: boolean; error: string | null; retry: () => void } {
  const fetchJson = useWorkspaceJsonFetcher();
  const query = useQuery({
    queryKey: projectsKeys.dbTables(projectId ?? ""),
    queryFn: ({ signal }) =>
      fetchJson<{ tables?: DbTable[] }>(`/api/projects/${projectId}/tables`, { signal }),
    enabled: Boolean(projectId) && options.enabled !== false,
  });
  const retry = React.useCallback(() => void query.refetch(), [query]);
  return {
    tables: query.data?.tables ?? [],
    loading: query.isLoading,
    error: errorText(query.error),
    retry,
  };
}

/** Remove one file node (by path) from a cached tree, recursively. */
function removeTreeEntry(
  entries: ProjectTree["entries"],
  path: string,
): ProjectTree["entries"] {
  return entries
    .filter((entry) => entry.path !== path)
    .map((entry) =>
      entry.children ? { ...entry, children: removeTreeEntry(entry.children, path) } : entry,
    );
}

/** Delete a Page/row file (contributor+) — optimistic removal from the tree. */
export function useDeletePage(projectId: string): {
  deletePage: (path: string) => Promise<void>;
  deleting: boolean;
} {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const treeKey = projectsKeys.tree(projectId);
  const mutation = useMutation({
    mutationFn: async (path: string) => {
      const res = await apiFetch(`/api/projects/${projectId}/pages/${encodePath(path)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        throw new Error((await res.text().catch(() => "")) || `delete failed ${res.status}`);
      }
    },
    onMutate: async (path) => {
      await queryClient.cancelQueries({ queryKey: treeKey });
      const prevTree = queryClient.getQueryData<ProjectTree>(treeKey);
      queryClient.setQueryData<ProjectTree>(treeKey, (prev) =>
        prev ? { ...prev, entries: removeTreeEntry(prev.entries, path) } : prev,
      );
      return { prevTree };
    },
    onError: (err, _path, context) => {
      if (context?.prevTree !== undefined) queryClient.setQueryData(treeKey, context.prevTree);
      toast.error(err instanceof Error ? err.message : t("Failed to delete page."));
    },
    onSuccess: (_data, path) => {
      // The page's own cache is now dangling — drop it entirely.
      queryClient.removeQueries({ queryKey: projectsKeys.page(projectId, path) });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: treeKey });
    },
  });
  return { deletePage: mutation.mutateAsync, deleting: mutation.isPending };
}

/** Delete a database Table (and all of its rows) — optimistic removal from the
 * overview list and the tree rail. */
export function useDeleteDbTable(projectId: string): {
  deleteDbTable: (tableId: string) => Promise<void>;
  deleting: boolean;
} {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const tablesKey = projectsKeys.dbTables(projectId);
  const treeKey = projectsKeys.tree(projectId);
  const mutation = useMutation({
    mutationFn: async (tableId: string) => {
      const res = await apiFetch(
        `/api/projects/${projectId}/tables/${encodeURIComponent(tableId)}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error((await res.text().catch(() => "")) || `delete failed ${res.status}`);
    },
    onMutate: async (tableId) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: tablesKey }),
        queryClient.cancelQueries({ queryKey: treeKey }),
      ]);
      const prevTables = queryClient.getQueryData<{ tables?: DbTable[] }>(tablesKey);
      const prevTree = queryClient.getQueryData<ProjectTree>(treeKey);
      queryClient.setQueryData<{ tables?: DbTable[] }>(tablesKey, (prev) =>
        prev ? { ...prev, tables: (prev.tables ?? []).filter((tbl) => tbl.id !== tableId) } : prev,
      );
      queryClient.setQueryData<ProjectTree>(treeKey, (prev) =>
        prev ? { ...prev, tables: (prev.tables ?? []).filter((tbl) => tbl.id !== tableId) } : prev,
      );
      return { prevTables, prevTree };
    },
    onError: (err, _tableId, context) => {
      if (context?.prevTables !== undefined) queryClient.setQueryData(tablesKey, context.prevTables);
      if (context?.prevTree !== undefined) queryClient.setQueryData(treeKey, context.prevTree);
      toast.error(err instanceof Error ? err.message : t("Failed to delete table."));
    },
    onSuccess: (_data, tableId) => {
      // The table's own caches are now dangling — drop them entirely.
      queryClient.removeQueries({ queryKey: projectsKeys.dbTable(projectId, tableId) });
      queryClient.removeQueries({ queryKey: projectsKeys.dbRowsAll(projectId, tableId) });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: tablesKey });
      void queryClient.invalidateQueries({ queryKey: treeKey });
    },
  });
  return { deleteDbTable: mutation.mutateAsync, deleting: mutation.isPending };
}

/** Run read-only SQL over the project's Tables DB (the SQL editor). Errors
 * (bad SQL, non-SELECT) surface inline in the editor, not as toasts. */
export function useDbTablesQuery(projectId: string): {
  runQuery: (input: { sql: string; limit?: number }) => Promise<DbQueryResult>;
  running: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const mutation = useMutation({
    mutationFn: async (input: { sql: string; limit?: number }): Promise<DbQueryResult> => {
      const res = await apiFetch(`/api/projects/${projectId}/tables-query`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const text = await res.text().catch(() => "");
      if (!res.ok) {
        // The runtime answers SQL problems as 400 { error } — show that message.
        let message = text || `query failed ${res.status}`;
        try {
          const parsed = JSON.parse(text) as { error?: unknown };
          if (typeof parsed.error === "string" && parsed.error) message = parsed.error;
        } catch {
          // not JSON — keep the raw text
        }
        throw new Error(message);
      }
      const body = JSON.parse(text) as Partial<DbQueryResult>;
      return { columns: body.columns ?? [], rows: body.rows ?? [] };
    },
  });
  return { runQuery: mutation.mutateAsync, running: mutation.isPending };
}

/** One database Table's definition (title + typed fields). */
export function useDbTable(
  projectId: string | null,
  tableId: string | null,
  options: RuntimeQueryOptions = {},
): { table: DbTable | null; loading: boolean; error: string | null; retry: () => void } {
  const fetchJson = useWorkspaceJsonFetcher();
  const query = useQuery({
    queryKey: projectsKeys.dbTable(projectId ?? "", tableId ?? ""),
    queryFn: ({ signal }) =>
      fetchJson<{ table?: DbTable }>(
        `/api/projects/${projectId}/tables/${encodeURIComponent(tableId ?? "")}`,
        { signal },
      ),
    enabled: Boolean(projectId) && Boolean(tableId) && options.enabled !== false,
    refetchInterval: options.pollMs,
  });
  const retry = React.useCallback(() => void query.refetch(), [query]);
  return {
    table: query.data?.table ?? null,
    loading: query.isLoading,
    error: errorText(query.error),
    retry,
  };
}

/** The runtime's rows-per-request cap (`MAX_ROWS_PAGE`) — one cached page. */
export const DB_ROWS_PAGE_SIZE = 500;

/** A database Table's rows — one offset page (the runtime caps a request at
 * 500 rows). A full page means there may be another one behind it. */
export function useDbRows(
  projectId: string | null,
  tableId: string | null,
  options: RuntimeQueryOptions & { page?: number; anchor?: string | null } = {},
): { rows: DbRow[]; loading: boolean; error: string | null; retry: () => void; offset: number; targetFound?: boolean } {
  const fetchJson = useWorkspaceJsonFetcher();
  const page = options.page ?? 0;
  const query = useQuery({
    queryKey: options.anchor ? [...projectsKeys.dbRows(projectId ?? "", tableId ?? "", 0), "anchor", options.anchor] : projectsKeys.dbRows(projectId ?? "", tableId ?? "", page),
    queryFn: ({ signal }) =>
      fetchJson<{ rows?: DbRow[]; offset?: number; target_found?: boolean }>(
        `/api/projects/${projectId}/tables/${encodeURIComponent(tableId ?? "")}/rows?limit=${DB_ROWS_PAGE_SIZE}&offset=${page * DB_ROWS_PAGE_SIZE}${options.anchor ? `&anchor=${encodeURIComponent(options.anchor)}` : ""}`,
        { signal },
      ),
    enabled: Boolean(projectId) && Boolean(tableId) && options.enabled !== false,
    refetchInterval: options.pollMs,
  });
  const retry = React.useCallback(() => void query.refetch(), [query]);
  return {
    rows: query.data?.rows ?? [],
    offset: query.data?.offset ?? page * DB_ROWS_PAGE_SIZE,
    targetFound: query.data?.target_found,
    loading: query.isLoading,
    error: errorText(query.error),
    retry,
  };
}

/** One Table an `html:` embed subscribed to — definition + first rows page.
 * `table` is null while loading and when the id resolves to no Table. */
export type DbTableFeed = { id: string; table: DbTable | null; rows: DbRow[] };

/** How often an embed's feed re-polls while its Page is open (and focused —
 * TanStack pauses intervals in background tabs). In-app grid edits already
 * arrive instantly via the shared query keys; the poll is what surfaces
 * agent-side writes without a reload. */
const DB_TABLE_FEED_REFETCH_MS = 30_000;

/**
 * Live data for an `html:` embed's `?table=` subscriptions (§4.3 data bridge).
 * Reuses the grid's exact query keys, so a cell edit / row add in the grid
 * updates every subscribed embed in the same render cycle. `ready` waits for
 * every query to settle once — errors settle too (a deleted Table must not
 * hold back the frame's data forever; it reports as `table: null`).
 */
export function useDbTableFeeds(
  projectId: string,
  tableIds: string[],
): { feeds: DbTableFeed[]; ready: boolean } {
  const fetchJson = useWorkspaceJsonFetcher();
  const tableQueries = useQueries({
    queries: tableIds.map((tableId) => ({
      queryKey: projectsKeys.dbTable(projectId, tableId),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        fetchJson<{ table?: DbTable }>(
          `/api/projects/${projectId}/tables/${encodeURIComponent(tableId)}`,
          { signal },
        ),
      refetchInterval: DB_TABLE_FEED_REFETCH_MS,
    })),
  });
  const rowQueries = useQueries({
    queries: tableIds.map((tableId) => ({
      queryKey: projectsKeys.dbRows(projectId, tableId, 0),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        fetchJson<{ rows?: DbRow[] }>(
          `/api/projects/${projectId}/tables/${encodeURIComponent(tableId)}/rows?limit=${DB_ROWS_PAGE_SIZE}&offset=0`,
          { signal },
        ),
      refetchInterval: DB_TABLE_FEED_REFETCH_MS,
    })),
  });
  const feeds = tableIds.map((id, i) => ({
    id,
    table: tableQueries[i]?.data?.table ?? null,
    rows: rowQueries[i]?.data?.rows ?? [],
  }));
  const settled = (q: { isSuccess: boolean; isError: boolean }) => q.isSuccess || q.isError;
  return {
    feeds,
    ready: tableQueries.every(settled) && rowQueries.every(settled),
  };
}

/** Create a database Table (used by the page editor's "Insert table"). */
export function useCreateDbTable(projectId: string): {
  createDbTable: (input: { title: string; fields?: CollectionColumn[] }) => Promise<DbTable>;
  creating: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (input: { title: string; fields?: CollectionColumn[] }) => {
      const res = await apiFetch(`/api/projects/${projectId}/tables`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      if (!res.ok) throw new Error((await res.text().catch(() => "")) || `create failed ${res.status}`);
      const body = (await res.json()) as { table?: DbTable };
      if (!body.table) throw new Error("missing table");
      return body.table;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: projectsKeys.tree(projectId) });
    },
  });
  return { createDbTable: mutation.mutateAsync, creating: mutation.isPending };
}

/** Update a database Table's title/fields. Optimistic on the table definition
 * and (for renames) the cached row cells; the server migrates row keys. */
export function useUpdateDbTable(
  projectId: string,
  tableId: string,
): {
  updateDbTable: (input: {
    title?: string;
    fields?: CollectionColumn[];
    renames?: { from: string; to: string }[];
  }) => Promise<void>;
  updating: boolean;
} {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const tableKey = projectsKeys.dbTable(projectId, tableId);
  const rowsPrefix = projectsKeys.dbRowsAll(projectId, tableId);
  const mutation = useMutation({
    mutationFn: async (input: {
      title?: string;
      fields?: CollectionColumn[];
      renames?: { from: string; to: string }[];
    }) => {
      const res = await apiFetch(`/api/projects/${projectId}/tables/${encodeURIComponent(tableId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      if (!res.ok) throw new Error((await res.text().catch(() => "")) || `update failed ${res.status}`);
    },
    onMutate: async (input) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: tableKey }),
        queryClient.cancelQueries({ queryKey: rowsPrefix }),
      ]);
      const prevTable = queryClient.getQueryData<{ table?: DbTable }>(tableKey);
      const prevRows: DbRowsSnapshot = queryClient.getQueriesData<{ rows?: DbRow[] }>({
        queryKey: rowsPrefix,
      });
      queryClient.setQueryData<{ table?: DbTable }>(tableKey, (prev) =>
        prev?.table
          ? {
              ...prev,
              table: {
                ...prev.table,
                ...(input.title !== undefined ? { title: input.title } : {}),
                ...(input.fields ? { fields: input.fields } : {}),
              },
            }
          : prev,
      );
      const renames = (input.renames ?? []).filter((r) => r.from !== r.to);
      if (renames.length > 0) {
        queryClient.setQueriesData<{ rows?: DbRow[] }>({ queryKey: rowsPrefix }, (prev) =>
          prev
            ? {
                ...prev,
                rows: (prev.rows ?? []).map((row) => {
                  const cells = { ...row.cells };
                  for (const { from, to } of renames) {
                    if (from in cells) {
                      cells[to] = cells[from];
                      delete cells[from];
                    }
                  }
                  return { ...row, cells };
                }),
              }
            : prev,
        );
      }
      return { prevTable, prevRows };
    },
    onError: (err, _input, context) => {
      if (context?.prevTable !== undefined) queryClient.setQueryData(tableKey, context.prevTable);
      if (context?.prevRows) restoreDbRows(queryClient, context.prevRows);
      toast.error(err instanceof Error ? err.message : t("Failed to update fields."));
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: tableKey });
      void queryClient.invalidateQueries({ queryKey: rowsPrefix });
      void queryClient.invalidateQueries({ queryKey: projectsKeys.tree(projectId) });
    },
  });
  return { updateDbTable: mutation.mutateAsync, updating: mutation.isPending };
}

/** Rollback snapshot for prefix-wide row-cache patches: every cached page. */
type DbRowsSnapshot = [readonly unknown[], { rows?: DbRow[] } | undefined][];

function restoreDbRows(queryClient: ReturnType<typeof useQueryClient>, snapshot: DbRowsSnapshot) {
  for (const [key, data] of snapshot) queryClient.setQueryData(key, data);
}

/** Add a row to a database Table — optimistic, instant in the grid. Appends to
 * the highest cached page (rows list in `created_at` order, so a new row
 * belongs at the tail). */
export function useAddDbRow(
  projectId: string,
  tableId: string,
): { addRow: (input: { cells: Record<string, unknown> }) => void; adding: boolean } {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const rowsPrefix = projectsKeys.dbRowsAll(projectId, tableId);
  const mutation = useMutation({
    mutationFn: async (input: { cells: Record<string, unknown> }) => {
      const res = await apiFetch(
        `/api/projects/${projectId}/tables/${encodeURIComponent(tableId)}/rows`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) },
      );
      if (!res.ok) throw new Error((await res.text().catch(() => "")) || `add row failed ${res.status}`);
      return (await res.json()) as { row?: DbRow };
    },
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: rowsPrefix });
      const previous: DbRowsSnapshot = queryClient.getQueriesData<{ rows?: DbRow[] }>({
        queryKey: rowsPrefix,
      });
      const optimistic: DbRow = { id: `tmp-${Date.now().toString(36)}`, cells: input.cells };
      // Append on the last cached page only — appending everywhere would show
      // the row once per page.
      const lastPage = previous.reduce<readonly unknown[] | null>((best, [key]) => {
        const page = key[rowsPrefix.length];
        const bestPage = best?.[rowsPrefix.length];
        return typeof page === "number" && (best === null || (typeof bestPage === "number" && page > bestPage))
          ? key
          : best;
      }, null);
      const targetKey = lastPage ?? projectsKeys.dbRows(projectId, tableId, 0);
      queryClient.setQueryData<{ rows?: DbRow[] }>(targetKey, (prev) => ({
        ...(prev ?? {}),
        rows: [...(prev?.rows ?? []), optimistic],
      }));
      return { previous };
    },
    onError: (err, _input, context) => {
      if (context?.previous) restoreDbRows(queryClient, context.previous);
      toast.error(err instanceof Error ? err.message : t("Failed to add row."));
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: rowsPrefix });
      void queryClient.invalidateQueries({ queryKey: projectsKeys.tree(projectId) });
    },
  });
  return { addRow: mutation.mutate, adding: mutation.isPending };
}

/** Cell-level row patch — optimistic. Null clears a cell. */
export function useEditDbRow(
  projectId: string,
  tableId: string,
): { editCell: (input: { rowId: string; updates: Record<string, unknown> }) => void; editing: boolean } {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const rowsPrefix = projectsKeys.dbRowsAll(projectId, tableId);
  const mutation = useMutation({
    mutationFn: async ({ rowId, updates }: { rowId: string; updates: Record<string, unknown> }) => {
      const res = await apiFetch(
        `/api/projects/${projectId}/tables/${encodeURIComponent(tableId)}/rows/${encodeURIComponent(rowId)}`,
        { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cells: updates }) },
      );
      if (!res.ok) throw new Error((await res.text().catch(() => "")) || `edit failed ${res.status}`);
    },
    onMutate: async ({ rowId, updates }) => {
      await queryClient.cancelQueries({ queryKey: rowsPrefix });
      const previous: DbRowsSnapshot = queryClient.getQueriesData<{ rows?: DbRow[] }>({
        queryKey: rowsPrefix,
      });
      queryClient.setQueriesData<{ rows?: DbRow[] }>({ queryKey: rowsPrefix }, (prev) =>
        prev
          ? {
              ...prev,
              rows: (prev.rows ?? []).map((row) =>
                row.id === rowId ? { ...row, cells: { ...row.cells, ...updates } } : row,
              ),
            }
          : prev,
      );
      return { previous };
    },
    onError: (err, _vars, context) => {
      if (context?.previous) restoreDbRows(queryClient, context.previous);
      toast.error(err instanceof Error ? err.message : t("Failed to save the change."));
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: rowsPrefix });
    },
  });
  return { editCell: mutation.mutate, editing: mutation.isPending };
}

/** Delete rows from a database Table — optimistic removal, one DELETE each. */
export function useDeleteDbRows(
  projectId: string,
  tableId: string,
): { deleteRows: (rowIds: string[]) => void; deleting: boolean } {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const rowsPrefix = projectsKeys.dbRowsAll(projectId, tableId);
  const mutation = useMutation({
    mutationFn: async (rowIds: string[]) => {
      for (const rowId of rowIds) {
        const res = await apiFetch(
          `/api/projects/${projectId}/tables/${encodeURIComponent(tableId)}/rows/${encodeURIComponent(rowId)}`,
          { method: "DELETE" },
        );
        if (!res.ok) throw new Error((await res.text().catch(() => "")) || `delete failed ${res.status}`);
      }
    },
    onMutate: async (rowIds) => {
      await queryClient.cancelQueries({ queryKey: rowsPrefix });
      const previous: DbRowsSnapshot = queryClient.getQueriesData<{ rows?: DbRow[] }>({
        queryKey: rowsPrefix,
      });
      const drop = new Set(rowIds);
      queryClient.setQueriesData<{ rows?: DbRow[] }>({ queryKey: rowsPrefix }, (prev) =>
        prev ? { ...prev, rows: (prev.rows ?? []).filter((row) => !drop.has(row.id)) } : prev,
      );
      return { previous };
    },
    onError: (err, _ids, context) => {
      if (context?.previous) restoreDbRows(queryClient, context.previous);
      toast.error(err instanceof Error ? err.message : t("Failed to delete rows."));
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: rowsPrefix });
      void queryClient.invalidateQueries({ queryKey: projectsKeys.tree(projectId) });
    },
  });
  return { deleteRows: mutation.mutate, deleting: mutation.isPending };
}

/** Add / remove / re-role members (project owner). Adding or removing an
 * agent triggers the runtime membership push on the server. */
export function useMemberMutations(projectId: string): {
  addMember: (input: { memberKind: "user" | "agent"; userId?: string; agentSlug?: string; role: string }) => Promise<void>;
  removeMember: (input: { memberKind: "user" | "agent"; userId?: string; agentSlug?: string }) => Promise<void>;
  pending: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const invalidate = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: projectsKeys.list(workspaceSlug) }),
    queryClient.invalidateQueries({ queryKey: projectsKeys.members(projectId) }),
    queryClient.invalidateQueries({ queryKey: projectsKeys.mentionables(projectId) }),
  ]);

  const add = useMutation({
    mutationFn: async (input: { memberKind: "user" | "agent"; userId?: string; agentSlug?: string; role: string }) => {
      const res = await apiFetch(`/api/projects/${projectId}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          member_kind: input.memberKind,
          user_id: input.userId,
          agent_slug: input.agentSlug,
          role: input.role,
        }),
      });
      // The picker shows this message as it is, so it must not be the raw JSON body.
      if (!res.ok) throw new Error(parseErrorBody(await res.text().catch(() => "")) || `add member failed ${res.status}`);
    },
    onSuccess: invalidate,
  });

  const remove = useMutation({
    mutationFn: async (input: { memberKind: "user" | "agent"; userId?: string; agentSlug?: string }) => {
      const params = new URLSearchParams({ member_kind: input.memberKind });
      if (input.userId) params.set("user_id", input.userId);
      if (input.agentSlug) params.set("agent_slug", input.agentSlug);
      const res = await apiFetch(`/api/projects/${projectId}/members?${params.toString()}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(parseErrorBody(await res.text().catch(() => "")) || `remove member failed ${res.status}`);
    },
    onSuccess: invalidate,
  });

  return {
    addMember: add.mutateAsync,
    removeMember: remove.mutateAsync,
    pending: add.isPending || remove.isPending,
  };
}

/** Resolve the caller's Project Manager ahead of the "create with agent" chat
 * handoff. The POST makes the agent a (contributor) member of the project when
 * it isn't one yet — Table tools attach through membership — so the members
 * and mentionables caches are invalidated on success. */
export function useProjectManagerHandoff(projectId: string): {
  resolveProjectManager: () => Promise<{ slug: string; name: string }>;
  resolving: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async () => {
      const res = await apiFetch(`/api/projects/${projectId}/project-manager`, { method: "POST" });
      if (!res.ok) {
        throw new Error(
          (await res.text().catch(() => "")) || `project manager handoff failed ${res.status}`,
        );
      }
      const body = (await res.json()) as { agent?: { slug?: string; name?: string } };
      if (!body.agent?.slug) throw new Error("project manager handoff returned no agent");
      return { slug: body.agent.slug, name: body.agent.name ?? body.agent.slug };
    },
    onSuccess: () => {
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: projectsKeys.list(workspaceSlug) }),
        queryClient.invalidateQueries({ queryKey: projectsKeys.members(projectId) }),
        queryClient.invalidateQueries({ queryKey: projectsKeys.mentionables(projectId) }),
      ]);
    },
  });
  return { resolveProjectManager: mutation.mutateAsync, resolving: mutation.isPending };
}

export type PersonCandidate = {
  userId: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
};

/** Workspace member list for the "add person" picker. Reuses the run-access
 * picker endpoint (any member can read it). Gate on `enabled` so views that
 * can't manage members never pay for the fetch. */
export function usePeopleCandidates(enabled: boolean): {
  people: PersonCandidate[];
  loading: boolean;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  const query = useQuery({
    queryKey: projectsKeys.peopleCandidates(workspaceSlug),
    queryFn: ({ signal }) =>
      fetchJson<{ members?: PersonCandidate[] }>("/api/agents/access/members", { signal }),
    enabled,
  });
  return { people: query.data?.members ?? [], loading: query.isLoading };
}

export type AgentCandidate = {
  slug: string;
  name: string | null;
  description: string | null;
  ownerUserId: string | null;
  /** `run_visibility` other than `private` — the workspace can run it. */
  shared: boolean;
  /** The caller owns it (`is_owner` as `/api/agents` decorates it). */
  isOwner: boolean;
};

type ApiAgentCandidateRow = {
  slug?: string | null;
  name?: string | null;
  description?: string | null;
  owner_user_id?: string | null;
  run_visibility?: string | null;
  is_owner?: boolean;
  can_run?: boolean;
};

/** Workspace agent list for the "add agent" picker. Shares the chat surface's
 * `/api/agents` cache entry (same key + same fetch), so opening the Members tab
 * after visiting chat/agents costs no extra request. Gate on `enabled` —
 * `/api/agents` touches the runtime, so non-managers must not trigger it.
 *
 * Carries ownership alongside identity: the picker groups agents by whose
 * they are (`agent-candidate-groups.ts`), because a roster where every member
 * has an identically named Agent Manager is unreadable as a flat list. */
export function useAgentCandidates(enabled: boolean): {
  agents: AgentCandidate[];
  loading: boolean;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  const query = useQuery({
    queryKey: chatKeys.runtimeAgents(workspaceSlug),
    queryFn: ({ signal }) =>
      fetchJson<{ agents?: ApiAgentCandidateRow[] }>("/api/agents", { signal }),
    enabled: enabled && Boolean(workspaceSlug),
  });
  const agents = React.useMemo<AgentCandidate[]>(
    () =>
      (query.data?.agents ?? [])
        .filter((row): row is ApiAgentCandidateRow & { slug: string } =>
          Boolean(row.slug) && row.can_run === true,
        )
        .map((row) => ({
          slug: row.slug,
          name: row.name ?? null,
          description: row.description?.trim() || null,
          ownerUserId: row.owner_user_id ?? null,
          shared: (row.run_visibility ?? "public") !== "private",
          isOwner: row.is_owner === true,
        })),
    [query.data],
  );
  return { agents, loading: query.isLoading };
}

/** Minimal debounced callback (no `use-debounce` dep). The latest `fn` is always
 * invoked; the returned `cancel` clears a pending call (e.g. on blur/unmount). */
export function useDebouncedCallback<A extends unknown[]>(
  fn: (...args: A) => void,
  delay: number,
): { run: (...args: A) => void; cancel: () => void } {
  const fnRef = React.useRef(fn);
  React.useEffect(() => {
    fnRef.current = fn;
  }, [fn]);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = React.useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);
  const run = React.useCallback(
    (...args: A) => {
      cancel();
      timer.current = setTimeout(() => fnRef.current(...args), delay);
    },
    [cancel, delay],
  );
  React.useEffect(() => cancel, [cancel]);
  return { run, cancel };
}
