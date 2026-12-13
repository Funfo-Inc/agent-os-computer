"use client";

import { Check, ChevronRight, FileText, Loader2, Search } from "lucide-react";
import * as React from "react";

import { uploadAttachmentDirect } from "@/components/chat/attachment-upload";
import { formatBytes } from "@/components/chat/workspace-tree";
import { ProjectsIcon } from "@/components/icons/emblems";
import type {
  ProjectAssetItem,
  ProjectAssetList,
  ProjectSummary,
} from "@/components/projects/types";
import type { ChatMessageAttachment } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * "Attach from a project" browser — a source inside the composer's attachment
 * popover (`attachment-source-popover.tsx`), sibling to the Drive and
 * agent-workspace browsers and sharing their contract: every picked file ends
 * up as a `ChatMessageAttachment` handed to `onSelect`, so any host that can
 * take a Drive pick can take a project pick.
 *
 * Two tabs, mirroring the workspace browser:
 *   - **Recent** (default): the newest assets across every project the caller
 *     can read, merged client-side from the per-project listings — no
 *     per-project digging for the common "grab what was just produced".
 *   - **Projects**: pick a project (`/api/projects` — the caller's
 *     member-visible list), then tick files from its Assets bundle
 *     (`/api/projects/:id/assets`; read access is the whole gate, enforced by
 *     the routes).
 *
 * Project assets live on the runtime volume, not in Drive, so attaching
 * copies each file's bytes through the browser into the caller's Drive via
 * the shared upload lane — `attachContext` decides the destination folder
 * ("Chat uploads" vs the feed's "Feed uploads"), exactly like a device
 * upload from that surface.
 */

type PendingAsset = {
  projectId: string;
  path: string;
  label: string;
};

const pendingKey = (projectId: string, path: string) => `${projectId}:${path}`;

type RecentAsset = {
  projectId: string;
  projectName: string;
  asset: ProjectAssetItem;
};

/** How many projects the Recent merge polls, and how many rows it keeps. */
const MAX_RECENT_PROJECTS = 25;
const MAX_RECENT_ROWS = 40;

export function ProjectAttachmentBrowser({
  attachContext,
  onSelect,
  onDone,
}: {
  /** Which surface's Drive folder receives the copies (default chat). */
  attachContext?: "chat" | "feed";
  onSelect: (attachment: ChatMessageAttachment) => void;
  /** Called after a clean attach run so the host popover can close. */
  onDone: () => void;
}) {
  const apiFetch = useWorkspaceApi();
  const t = useT();
  const [mode, setMode] = React.useState<"recent" | "projects">("recent");

  const [projects, setProjects] = React.useState<ProjectSummary[]>([]);
  const [projectsLoading, setProjectsLoading] = React.useState(true);

  // Recent tab: merged per-project listings, newest first.
  const [recent, setRecent] = React.useState<RecentAsset[]>([]);
  const [recentLoading, setRecentLoading] = React.useState(true);

  // Projects tab: the opened project's own listing.
  const [project, setProject] = React.useState<ProjectSummary | null>(null);
  const [assets, setAssets] = React.useState<ProjectAssetItem[]>([]);
  const [assetsLoading, setAssetsLoading] = React.useState(false);

  const [pending, setPending] = React.useState<Map<string, PendingAsset>>(new Map());
  const [attaching, setAttaching] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState("");
  const q = query.trim().toLowerCase();

  const listAssets = React.useCallback(
    async (projectId: string, signal?: AbortSignal): Promise<ProjectAssetItem[]> => {
      const res = await apiFetch(`/api/projects/${encodeURIComponent(projectId)}/assets`, {
        cache: "no-store",
        signal,
      });
      const body = (await res.json().catch(() => null)) as ProjectAssetList | null;
      if (!res.ok) throw new Error(`listing failed (${res.status})`);
      return body?.assets ?? [];
    },
    [apiFetch],
  );

  // One load feeds both tabs: the project list directly, and the Recent merge
  // from it. A project whose listing fails (or a runtime that's asleep) just
  // contributes nothing — Recent degrades to whatever answered.
  React.useEffect(() => {
    const ctrl = new AbortController();
    void (async () => {
      let live: ProjectSummary[] = [];
      try {
        const res = await apiFetch("/api/projects", { cache: "no-store", signal: ctrl.signal });
        if (!res.ok) throw new Error(await res.text());
        const body = (await res.json()) as { projects?: ProjectSummary[] };
        live = (body.projects ?? []).filter((row) => !row.archived_at);
        setProjects(live);
      } catch (err) {
        if ((err as { name?: string } | null)?.name === "AbortError") return;
        setError(err instanceof Error ? err.message : String(err));
        setRecentLoading(false);
        return;
      } finally {
        if (!ctrl.signal.aborted) setProjectsLoading(false);
      }
      try {
        const listed = await Promise.allSettled(
          live.slice(0, MAX_RECENT_PROJECTS).map(async (row) => ({
            row,
            assets: await listAssets(row.id, ctrl.signal),
          })),
        );
        if (ctrl.signal.aborted) return;
        const merged: RecentAsset[] = [];
        for (const result of listed) {
          if (result.status !== "fulfilled") continue;
          for (const asset of result.value.assets) {
            merged.push({
              projectId: result.value.row.id,
              projectName: result.value.row.name,
              asset,
            });
          }
        }
        merged.sort((a, b) => (a.asset.updated_at < b.asset.updated_at ? 1 : -1));
        setRecent(merged.slice(0, MAX_RECENT_ROWS));
      } finally {
        if (!ctrl.signal.aborted) setRecentLoading(false);
      }
    })();
    return () => ctrl.abort();
  }, [apiFetch, listAssets]);

  const openProject = React.useCallback(
    async (row: ProjectSummary) => {
      setProject(row);
      setAssets([]);
      setError(null);
      setAssetsLoading(true);
      try {
        setAssets(await listAssets(row.id));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setAssetsLoading(false);
      }
    },
    [listAssets],
  );

  const backToProjects = React.useCallback(() => {
    setProject(null);
    setAssets([]);
    setError(null);
  }, []);

  const togglePending = React.useCallback((asset: PendingAsset) => {
    setPending((prev) => {
      const key = pendingKey(asset.projectId, asset.path);
      const next = new Map(prev);
      if (next.has(key)) next.delete(key);
      else next.set(key, asset);
      return next;
    });
  }, []);

  const attachSelected = React.useCallback(async () => {
    const selected = Array.from(pending.values());
    if (selected.length === 0) return;
    setAttaching(true);
    setError(null);
    const attachOne = async (asset: PendingAsset): Promise<ChatMessageAttachment> => {
      // The asset byte route enforces project read access; the copy then
      // becomes a normal Drive object owned by the caller, so what happens to
      // it next is governed by Drive, not by project membership.
      const res = await apiFetch(
        `/api/projects/${encodeURIComponent(asset.projectId)}/assets/${encodeAssetPath(asset.path)}`,
        { cache: "no-store" },
      );
      if (!res.ok) throw new Error(`download failed (${res.status})`);
      const blob = await res.blob();
      const uploaded = await uploadAttachmentDirect(
        apiFetch,
        new File([blob], asset.label, {
          type: blob.type || "application/octet-stream",
        }),
        { context: attachContext },
      );
      return {
        driveObjectId: uploaded.driveObjectId,
        filename: uploaded.filename,
        mimeType: uploaded.mimeType,
        sizeBytes: uploaded.sizeBytes,
        downloadUrl: uploaded.downloadUrl,
      };
    };
    const results = await Promise.allSettled(selected.map(attachOne));
    const failures: string[] = [];
    const stillPending = new Map<string, PendingAsset>();
    results.forEach((result, index) => {
      const asset = selected[index]!;
      if (result.status === "fulfilled") {
        onSelect(result.value);
      } else {
        stillPending.set(pendingKey(asset.projectId, asset.path), asset);
        failures.push(asset.label);
      }
    });
    setAttaching(false);
    if (failures.length > 0) {
      setPending(stillPending);
      setError(t("Could not attach: {files}", { files: failures.join(", ") }));
      return;
    }
    setPending(new Map());
    onDone();
  }, [apiFetch, attachContext, onDone, onSelect, pending, t]);

  const filteredRecent = q
    ? recent.filter(
        (row) =>
          row.asset.path.toLowerCase().includes(q) ||
          row.projectName.toLowerCase().includes(q),
      )
    : recent;
  const filteredProjects = q
    ? projects.filter(
        (row) =>
          row.name.toLowerCase().includes(q) ||
          (row.description ?? "").toLowerCase().includes(q),
      )
    : projects;
  const filteredAssets = q
    ? assets.filter((asset) => asset.path.toLowerCase().includes(q))
    : assets;

  const pendingCount = pending.size;

  const tickMark = (isPending: boolean) => (
    <span
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors",
        isPending
          ? "border-sidebar-primary bg-sidebar-primary text-sidebar-primary-foreground"
          : "border-muted-foreground/40",
      )}
      aria-hidden
    >
      {isPending ? <Check className="size-3.5" /> : null}
    </span>
  );

  const assetRow = (input: {
    projectId: string;
    path: string;
    meta: string;
  }): React.ReactElement => {
    const label = input.path.split("/").pop() || input.path;
    const key = pendingKey(input.projectId, input.path);
    const isPending = pending.has(key);
    return (
      <button
        key={key}
        type="button"
        disabled={attaching}
        onClick={() =>
          togglePending({ projectId: input.projectId, path: input.path, label })
        }
        className={cn(
          "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-muted",
          isPending && "bg-sidebar-primary/10",
        )}
      >
        <FileText className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{label}</div>
          <div className="truncate text-[11px] text-muted-foreground">{input.meta}</div>
        </div>
        {tickMark(isPending)}
      </button>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-b px-3 py-2">
        <div className="inline-flex rounded-lg bg-muted p-0.5 text-xs">
          <button
            type="button"
            className={cn(
              "rounded-md px-2.5 py-1 transition-colors",
              mode === "recent"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
            onClick={() => setMode("recent")}
          >
            {t("Recent")}
          </button>
          <button
            type="button"
            className={cn(
              "rounded-md px-2.5 py-1 transition-colors",
              mode === "projects"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
            onClick={() => setMode("projects")}
          >
            {t("Projects")}
          </button>
        </div>
        <div className="relative mt-2">
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("Filter by name…")}
            className="h-8 pl-7 text-sm"
          />
        </div>
        {mode === "projects" && project ? (
          <div className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground">
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded px-1 py-0.5 hover:bg-muted hover:text-foreground"
              onClick={backToProjects}
            >
              ← {t("Back")}
            </button>
            <span className="mx-1 truncate font-medium text-foreground">{project.name}</span>
          </div>
        ) : null}
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="p-2">
          {mode === "recent" ? (
            recentLoading ? (
              <ListSkeleton />
            ) : error && recent.length === 0 ? (
              <ErrorNotice message={error} />
            ) : filteredRecent.length === 0 ? (
              <div className="p-6 text-center text-sm text-muted-foreground">
                {recent.length > 0 ? t("No matching files.") : t("No recent files yet.")}
              </div>
            ) : (
              <div className="space-y-1">
                {filteredRecent.map((row) =>
                  assetRow({
                    projectId: row.projectId,
                    path: row.asset.path,
                    meta: `${row.projectName}${
                      row.asset.size != null ? ` · ${formatBytes(row.asset.size)}` : ""
                    }`,
                  }),
                )}
              </div>
            )
          ) : !project ? (
            projectsLoading ? (
              <ListSkeleton />
            ) : error && projects.length === 0 ? (
              <ErrorNotice message={error} />
            ) : filteredProjects.length === 0 ? (
              <div className="p-6 text-center text-sm text-muted-foreground">
                {projects.length > 0 ? t("No matching files.") : t("No projects yet.")}
              </div>
            ) : (
              <div className="space-y-1">
                {filteredProjects.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => void openProject(row)}
                    className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-muted"
                  >
                    {row.icon ? (
                      <span className="w-5 shrink-0 text-center text-base leading-none">
                        {row.icon}
                      </span>
                    ) : (
                      <ProjectsIcon className="size-5 shrink-0 text-muted-foreground" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{row.name}</div>
                      {row.description ? (
                        <div className="truncate text-[11px] text-muted-foreground">
                          {row.description}
                        </div>
                      ) : null}
                    </div>
                    <ChevronRight className="size-4 text-muted-foreground" />
                  </button>
                ))}
              </div>
            )
          ) : assetsLoading ? (
            <ListSkeleton />
          ) : error && assets.length === 0 ? (
            <ErrorNotice message={error} />
          ) : filteredAssets.length === 0 ? (
            <div className="p-6 text-center text-sm text-muted-foreground">
              {assets.length > 0
                ? t("No matching files.")
                : t("No files in this project yet.")}
            </div>
          ) : (
            <div className="space-y-1">
              {filteredAssets.map((asset) =>
                assetRow({
                  projectId: project.id,
                  path: asset.path,
                  meta: `${asset.path}${
                    asset.size != null ? ` · ${formatBytes(asset.size)}` : ""
                  }`,
                }),
              )}
            </div>
          )}
        </div>
      </ScrollArea>
      {pendingCount > 0 ? (
        <div className="border-t px-3 py-2.5">
          {error ? <p className="mb-2 text-[11px] text-destructive">{error}</p> : null}
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">
              {t("{count} selected", { count: pendingCount })}
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={attaching}
                onClick={() => setPending(new Map())}
              >
                {t("Clear")}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={attaching}
                onClick={() => void attachSelected()}
                className="gap-1.5"
              >
                {attaching ? <Loader2 className="size-3.5 animate-spin" /> : null}
                {`${t("Attach")} (${pendingCount})`}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Asset paths are slash-joined; encode per segment like the assets tab does. */
function encodeAssetPath(path: string): string {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function ListSkeleton() {
  return (
    <div className="space-y-2 p-2">
      {Array.from({ length: 6 }).map((_, index) => (
        <Skeleton key={index} className="h-10 rounded-lg" />
      ))}
    </div>
  );
}

function ErrorNotice({ message }: { message: string }) {
  return (
    <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
      {message}
    </div>
  );
}
