"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { driveKeys } from "@/lib/query/keys";
import type { DriveObjectRow } from "@/lib/supabase/types";

/**
 * Client-side wiring for /drive — listings, storage, and actions.
 *
 * Cross-component invalidation uses a single window event
 * (`agent-os:drive-changed`) emitted by every action; both `useDriveListing`
 * and `useDriveStorage` subscribe and refresh themselves. Same shape as
 * the runtime form's `agent-os:runtime-created` event in
 * `src/components/runtime/runtime-create-form.tsx`.
 */

export const DRIVE_CHANGED_EVENT = "agent-os:drive-changed";

function emitChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(DRIVE_CHANGED_EVENT));
}

function useChangeListener(refresh: () => void) {
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const handler = () => refresh();
    window.addEventListener(DRIVE_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DRIVE_CHANGED_EVENT, handler);
  }, [refresh]);
}

async function readError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    if (body && typeof body.error === "string" && body.error.length > 0) return body.error;
  } catch {
    /* fall through */
  }
  return `HTTP ${res.status}`;
}

export type DriveBreadcrumb = Array<
  Pick<DriveObjectRow, "id" | "filename" | "parent_id">
>;

/** Owner display info for badging another member's rows in the owner view. */
export type DriveMemberLabel = { name: string | null; email: string | null };

export type DriveListing = {
  rows: DriveObjectRow[];
  breadcrumb: DriveBreadcrumb;
  /** The caller's own user id. Rows with a different `owner_user_id` are foreign. */
  viewerUserId?: string;
  /** Present only in the workspace-owner view: foreign owner id → display info. */
  owners?: Record<string, DriveMemberLabel>;
  /**
   * Whether the current location accepts writes from the caller. False when a
   * workspace owner browses into a member's (read-only) folder. Defaults to
   * true when absent (e.g. trash/shared/recent responses).
   */
  folderWritable?: boolean;
};

export type DriveStorage = {
  usedBytes: number;
  capBytes: number;
  fileCount: number;
  byKind: Record<string, number>;
  cloud: import("@/lib/storage/cloud-usage-core").CloudStorageSummary & { capGb: number };
};

type ListingMode =
  | { kind: "folder"; parentId: string | null }
  | { kind: "shared" }
  | { kind: "trash" }
  | { kind: "recent" };

function driveListingModeKey(mode: ListingMode): string {
  return mode.kind === "trash"
    ? "trash"
    : mode.kind === "recent"
      ? "recent"
      : mode.kind === "shared"
        ? "shared"
        : `folder:${mode.parentId ?? "root"}`;
}

function driveListingUrl(mode: ListingMode): URL {
  const url = new URL("/api/drive/objects", window.location.origin);
  if (mode.kind === "trash") {
    url.searchParams.set("trashed", "true");
  } else if (mode.kind === "recent") {
    url.searchParams.set("recent", "true");
  } else if (mode.kind === "shared") {
    url.searchParams.set("shared", "true");
  } else if (mode.parentId) {
    url.searchParams.set("parentId", mode.parentId);
  }
  return url;
}

async function fetchDriveListing(
  apiFetch: typeof fetch,
  mode: ListingMode,
  signal?: AbortSignal,
): Promise<DriveListing> {
  const res = await apiFetch(driveListingUrl(mode), {
    cache: "no-store",
    signal,
  });
  if (!res.ok) throw new Error(await readError(res));
  return (await res.json()) as DriveListing;
}

export function useDriveListing(mode: ListingMode): {
  data: DriveListing | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  prefetch: (nextMode: ListingMode) => Promise<void>;
} {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const modeKey = driveListingModeKey(mode);
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: driveKeys.listing(modeKey, workspaceSlug),
    queryFn: ({ signal }) => fetchDriveListing(apiFetch, mode, signal),
    staleTime: 30_000,
  });

  const refresh = React.useCallback(async () => {
    await query.refetch();
  }, [query]);

  const prefetch = React.useCallback(
    async (nextMode: ListingMode) => {
      const nextKey = driveListingModeKey(nextMode);
      try {
        await queryClient.prefetchQuery({
          queryKey: driveKeys.listing(nextKey, workspaceSlug),
          queryFn: ({ signal }) => fetchDriveListing(apiFetch, nextMode, signal),
          staleTime: 30_000,
        });
      } catch {
        // Prefetch is an opportunistic hint; normal navigation surfaces errors.
      }
    },
    [apiFetch, queryClient, workspaceSlug],
  );

  useChangeListener(() => {
    void queryClient.invalidateQueries({ queryKey: driveKeys.all });
  });

  return {
    data: query.data ?? null,
    loading: query.isLoading,
    error: query.error instanceof Error ? query.error.message : null,
    refresh,
    prefetch,
  };
}

export function useDriveStorage(): {
  data: DriveStorage | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
} {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: driveKeys.storage(workspaceSlug),
    queryFn: async ({ signal }) => {
      const res = await apiFetch("/api/drive/storage", {
        cache: "no-store",
        signal,
      });
      if (!res.ok) throw new Error(await readError(res));
      return (await res.json()) as DriveStorage;
    },
  });
  const refresh = React.useCallback(async () => {
    await query.refetch();
  }, [query]);

  useChangeListener(() => {
    void queryClient.invalidateQueries({ queryKey: driveKeys.all });
  });

  return {
    data: query.data ?? null,
    loading: query.isLoading,
    error: query.error instanceof Error ? query.error.message : null,
    refresh,
  };
}

export type UploadProgress = {
  filename: string;
  loaded: number;
  total: number;
  // 0 = queued, 1 = init, 2 = uploading, 3 = finalizing, 4 = done, -1 = failed
  phase: 0 | 1 | 2 | 3 | 4 | -1;
  error?: string;
  object?: DriveObjectRow;
};

export type DriveUploadResult = {
  objects: DriveObjectRow[];
  failures: Array<{ filename: string; error: string }>;
};

/**
 * Direct-to-R2 upload of one file. Uses XMLHttpRequest for the PUT step so
 * we can surface progress (the fetch API can't report request body progress
 * yet). Returns the finalized DriveObjectRow.
 */
async function uploadOneFile(
  file: File,
  parentId: string | null,
  onProgress: (loaded: number, total: number) => void,
  signal: AbortSignal | undefined,
  apiFetch: typeof fetch,
): Promise<DriveObjectRow> {
  const initRes = await apiFetch("/api/drive/uploads/init", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    signal,
    body: JSON.stringify({
      filename: file.name,
      mimeType: file.type || "application/octet-stream",
      sizeBytes: file.size,
      parentId,
    }),
  });
  if (!initRes.ok) throw new Error(await readError(initRes));
  const { object, uploadUrl } = (await initRes.json()) as {
    object: DriveObjectRow;
    uploadUrl: string;
  };

  await uploadFileDirectToR2(
    file,
    uploadUrl,
    object.mime_type ?? "application/octet-stream",
    onProgress,
    signal,
  );

  const finalizeRes = await apiFetch("/api/drive/uploads/finalize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    signal,
    body: JSON.stringify({ objectId: object.id }),
  });
  if (!finalizeRes.ok) throw new Error(await readError(finalizeRes));
  const finalized = (await finalizeRes.json()) as { object: DriveObjectRow };
  return finalized.object;
}

async function uploadFileDirectToR2(
  file: File,
  uploadUrl: string,
  mimeType: string,
  onProgress: (loaded: number, total: number) => void,
  signal: AbortSignal | undefined,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrl, true);
    xhr.setRequestHeader("Content-Type", mimeType);
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) onProgress(ev.loaded, ev.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(file.size, file.size);
        resolve();
      } else {
        reject(new Error(`R2 PUT failed: ${xhr.status}`));
      }
    };
    xhr.onerror = () => reject(new Error("R2 PUT network error"));
    xhr.onabort = () => reject(new DOMException("Aborted", "AbortError"));
    if (signal) {
      const onAbort = () => xhr.abort();
      if (signal.aborted) xhr.abort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }
    xhr.send(file);
  });
}

export function useDriveActions(): {
  uploadFiles: (
    files: File[] | FileList,
    parentId: string | null,
    onProgress?: (entries: UploadProgress[]) => void,
  ) => Promise<DriveUploadResult>;
  createFolder: (name: string, parentId: string | null) => Promise<DriveObjectRow>;
  rename: (objectId: string, filename: string) => Promise<DriveObjectRow>;
  move: (objectId: string, parentId: string | null) => Promise<DriveObjectRow>;
  trash: (objectId: string) => Promise<void>;
  restore: (objectId: string) => Promise<void>;
  deletePermanent: (objectId: string) => Promise<void>;
  getDownloadUrl: (objectId: string) => Promise<string>;
  getDownloadZip: (objectIds: string[]) => Promise<Blob>;
} {
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const invalidateDrive = React.useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: driveKeys.all });
    emitChanged();
  }, [queryClient]);
  const uploadFiles = React.useCallback(
    async (
      input: File[] | FileList,
      parentId: string | null,
      onProgress?: (entries: UploadProgress[]) => void,
    ): Promise<DriveUploadResult> => {
      const files = Array.from(input as ArrayLike<File>);
      const entries: UploadProgress[] = files.map((f) => ({
        filename: f.name,
        loaded: 0,
        total: f.size,
        phase: 0,
      }));
      const emit = () => onProgress?.(entries.map((e) => ({ ...e })));
      emit();

      const results: DriveObjectRow[] = [];
      const failures: DriveUploadResult["failures"] = [];
      // Sequential upload keeps the UI predictable and avoids hammering R2;
      // can parallelize later if needed.
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        const entry = entries[i];
        try {
          entry.phase = 1;
          emit();
          const obj = await uploadOneFile(
            file,
            parentId,
            (loaded, total) => {
              entry.phase = 2;
              entry.loaded = loaded;
              entry.total = total;
              emit();
            },
            undefined,
            apiFetch,
          );
          entry.phase = 3;
          emit();
          entry.phase = 4;
          entry.object = obj;
          entry.loaded = entry.total;
          emit();
          results.push(obj);
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          entry.phase = -1;
          entry.error = error;
          failures.push({ filename: file.name, error });
          emit();
        }
      }
      invalidateDrive();
      return { objects: results, failures };
    },
    [apiFetch, invalidateDrive],
  );

  const createFolder = React.useCallback(
    async (name: string, parentId: string | null): Promise<DriveObjectRow> => {
      const res = await apiFetch("/api/drive/folders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ name, parentId }),
      });
      if (!res.ok) throw new Error(await readError(res));
      const body = (await res.json()) as { object: DriveObjectRow };
      invalidateDrive();
      return body.object;
    },
    [apiFetch, invalidateDrive],
  );

  const rename = React.useCallback(
    async (objectId: string, filename: string): Promise<DriveObjectRow> => {
      const res = await apiFetch(`/api/drive/objects/${objectId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ filename }),
      });
      if (!res.ok) throw new Error(await readError(res));
      const body = (await res.json()) as { object: DriveObjectRow };
      invalidateDrive();
      return body.object;
    },
    [apiFetch, invalidateDrive],
  );

  const move = React.useCallback(
    async (objectId: string, parentId: string | null): Promise<DriveObjectRow> => {
      const res = await apiFetch(`/api/drive/objects/${objectId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ parentId }),
      });
      if (!res.ok) throw new Error(await readError(res));
      const body = (await res.json()) as { object: DriveObjectRow };
      invalidateDrive();
      return body.object;
    },
    [apiFetch, invalidateDrive],
  );

  const trash = React.useCallback(async (objectId: string): Promise<void> => {
    const res = await apiFetch(`/api/drive/objects/${objectId}/trash`, {
      method: "POST",
      cache: "no-store",
    });
    if (!res.ok) throw new Error(await readError(res));
    invalidateDrive();
  }, [apiFetch, invalidateDrive]);

  const restore = React.useCallback(async (objectId: string): Promise<void> => {
    const res = await apiFetch(`/api/drive/objects/${objectId}/restore`, {
      method: "POST",
      cache: "no-store",
    });
    if (!res.ok) throw new Error(await readError(res));
    invalidateDrive();
  }, [apiFetch, invalidateDrive]);

  const deletePermanent = React.useCallback(
    async (objectId: string): Promise<void> => {
      const res = await apiFetch(`/api/drive/objects/${objectId}`, {
        method: "DELETE",
        cache: "no-store",
      });
      if (!res.ok) throw new Error(await readError(res));
      invalidateDrive();
    },
    [apiFetch, invalidateDrive],
  );

  const getDownloadUrl = React.useCallback(
    async (objectId: string): Promise<string> => {
      const res = await apiFetch(`/api/drive/objects/${objectId}/download`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error(await readError(res));
      const body = (await res.json()) as { url: string };
      return body.url;
    },
    [apiFetch],
  );

  const getDownloadZip = React.useCallback(
    async (objectIds: string[]): Promise<Blob> => {
      const res = await apiFetch("/api/drive/objects/download-zip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ objectIds }),
      });
      if (!res.ok) throw new Error(await readError(res));
      return await res.blob();
    },
    [apiFetch],
  );

  return {
    uploadFiles,
    createFolder,
    rename,
    move,
    trash,
    restore,
    deletePermanent,
    getDownloadUrl,
    getDownloadZip,
  };
}
