"use client";

import { ChevronDown, ChevronRight, Folder, HardDrive, RefreshCw } from "lucide-react";
import * as React from "react";

import { CloudStorageMeter } from "@/components/settings/cloud-storage-meter";
import { SectionCard, WorkspacePage } from "@/components/shell/page-layout";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { DRIVE_BUCKET_LABELS, formatDriveBytes, hideLocalOwnerAddress, type DriveBucket } from "@/components/drive/drive-display";
import { DRIVE_FILES_LABEL } from "@/components/drive/local-drive";
import { useDriveListing, useDriveStorage } from "@/components/drive/use-drive";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import { cn } from "@/lib/utils";

function describeDriveError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function DriveErrorBanner({ error, onRetry }: { error: string; onRetry: () => void }) {
  const t = useT();

  return (
    <div className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
      <div className="flex-1">{error}</div>
      <Button size="sm" variant="ghost" className="h-6 px-2" onClick={onRetry}>
        {t("Retry")}
      </Button>
    </div>
  );
}

/**
 * Folder picker for "Move to…" actions. Renders the live folder tree (no
 * trashed rows) by lazily fetching children on expand. v1 uses the listing
 * API directly so we don't need a dedicated tree endpoint.
 */
export function DriveMoveDialog({
  open,
  sourceIds,
  currentParentId,
  onClose,
  onPick,
}: {
  open: boolean;
  sourceIds: string[];
  currentParentId: string | null;
  onClose: () => void;
  onPick: (targetId: string | null) => void;
}) {
  const [pickedId, setPickedId] = React.useState<string | null>(currentParentId);
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      role="dialog"
      onClick={onClose}
    >
      <div
        className="flex max-h-[60vh] w-[420px] flex-col overflow-hidden rounded-lg border bg-card shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b px-4 py-3">
          <div className="text-sm font-semibold">
            Move {sourceIds.length} item{sourceIds.length === 1 ? "" : "s"}
          </div>
          <div className="text-xs text-muted-foreground">
            Pick a destination folder. Cycles are rejected automatically.
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          <DriveFolderTree
            excludeIds={new Set(sourceIds)}
            pickedId={pickedId}
            onPick={setPickedId}
          />
        </div>
        <div className="flex items-center justify-end gap-2 border-t px-4 py-2">
          <Button size="sm" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" onClick={() => onPick(pickedId)}>
            Move here
          </Button>
        </div>
      </div>
    </div>
  );
}

export function DriveFolderTree({
  excludeIds,
  pickedId,
  onPick,
}: {
  excludeIds: Set<string>;
  pickedId: string | null;
  onPick: (id: string | null) => void;
}) {
  const t = useT();
  return (
    <div className="space-y-0.5">
      <button
        type="button"
        onClick={() => onPick(null)}
        className={cn(
          "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs",
          pickedId === null ? "bg-muted" : "hover:bg-muted/50",
        )}
      >
        <HardDrive className="size-3.5 text-sky-600 dark:text-sky-400" />
        {t(DRIVE_FILES_LABEL)}
      </button>
      <DriveFolderTreeNode
        parentId={null}
        depth={1}
        excludeIds={excludeIds}
        pickedId={pickedId}
        onPick={onPick}
      />
    </div>
  );
}

export function DriveFolderTreeNode({
  parentId,
  depth,
  excludeIds,
  pickedId,
  onPick,
}: {
  parentId: string | null;
  depth: number;
  excludeIds: Set<string>;
  pickedId: string | null;
  onPick: (id: string | null) => void;
}) {
  const t = useT();
  const { data, loading, error } = useDriveListing({ kind: "folder", parentId });
  const [expanded, setExpanded] = React.useState<Set<string>>(() => new Set());
  // The workspace-owner listing includes other members' folders, but a member's
  // file can only move within its own owner's tree — surface own folders only.
  const viewerUserId = data?.viewerUserId;
  const folders = (data?.rows ?? []).filter(
    (r) =>
      r.kind === "folder" &&
      !excludeIds.has(r.id) &&
      (!viewerUserId || !r.owner_user_id || r.owner_user_id === viewerUserId),
  );
  if (loading && !data) {
    return <div className="px-2 py-1 text-[11px] text-muted-foreground">{t("Loading…")}</div>;
  }
  if (error) {
    return <div className="px-2 py-1 text-[11px] text-rose-600 dark:text-rose-400">{error}</div>;
  }
  if (folders.length === 0) {
    return null;
  }
  return (
    <div>
      {folders.map((folder) => {
        const isExpanded = expanded.has(folder.id);
        return (
          <div key={folder.id}>
            <div className="flex items-center gap-1">
              <button
                type="button"
                className="flex size-5 items-center justify-center text-muted-foreground hover:text-foreground"
                onClick={() => {
                  setExpanded((prev) => {
                    const out = new Set(prev);
                    if (out.has(folder.id)) out.delete(folder.id);
                    else out.add(folder.id);
                    return out;
                  });
                }}
                aria-label={isExpanded ? t("Collapse") : t("Expand")}
              >
                {isExpanded ? (
                  <ChevronDown className="size-3" />
                ) : (
                  <ChevronRight className="size-3" />
                )}
              </button>
              <button
                type="button"
                onClick={() => onPick(folder.id)}
                className={cn(
                  "flex flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs",
                  pickedId === folder.id ? "bg-muted" : "hover:bg-muted/50",
                )}
                style={{ paddingLeft: `${depth * 8 + 8}px` }}
              >
                <Folder className="size-3.5 text-sky-600 dark:text-sky-400" />
                <span className="truncate">{hideLocalOwnerAddress(folder.filename, t)}</span>
              </button>
            </div>
            {isExpanded && (
              <DriveFolderTreeNode
                parentId={folder.id}
                depth={depth + 1}
                excludeIds={excludeIds}
                pickedId={pickedId}
                onPick={onPick}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

export function DriveStoragePage() {
  const t = useT();
  // In a personal edition these files are on the person's own computer, and
  // there is no allowance to measure them against.
  const local = isLocalEdition();
  const { data, loading, error, refresh } = useDriveStorage();
  const used = data?.usedBytes ?? 0;
  const cap = data?.capBytes ?? 0;
  const buckets: DriveBucket[] = [
    "documents",
    "images",
    "video",
    "audio",
    "code",
    "data",
    "other",
  ];
  return (
    <WorkspacePage
      title={t("Storage usage")}
      subtitle={
        loading && !data
          ? t("Calculating usage…")
          : t(local ? "Files kept in Drive on this computer." : "Cloud files stored for this agent computer.")
      }
      action={
        <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => void refresh()}>
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          {t("Refresh")}
        </Button>
      }
    >
      {error && (
        <DriveErrorBanner error={error} onRetry={() => void refresh()} />
      )}
      {local ? null : (
        <SectionCard title={t("Usage")}>
          <CloudStorageMeter capGb={data?.cloud.capGb ?? cap / 1024 ** 3} usage={data?.cloud ?? null} loading={loading && !data} />
        </SectionCard>
      )}
      <SectionCard title={t("Your Drive files by type")}>
        <p className="mb-4 text-xs text-muted-foreground">
          {t("{count} active file(s) · {bytes}", { count: data?.fileCount ?? 0, bytes: formatDriveBytes(used) })}
        </p>
        {loading && !data ? (
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-6 w-full" />
            ))}
          </div>
        ) : (
          <div className="space-y-3">
            {buckets.map((bucket) => {
              const size = data?.byKind[bucket] ?? 0;
              const bucketPct = used > 0 ? Math.round((size / used) * 100) : 0;
              return (
                <div key={bucket} className="space-y-1.5">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-medium">{t(DRIVE_BUCKET_LABELS[bucket])}</span>
                    <span className="ml-auto tabular-nums text-muted-foreground">
                      {formatDriveBytes(size)} ({bucketPct}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="agent-os-progress-fill h-full"
                      style={{ width: `${bucketPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </SectionCard>
    </WorkspacePage>
  );
}
