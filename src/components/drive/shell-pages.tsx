"use client";

import {
  AlertTriangle,
  Check,
  ChevronRight,
  Download,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Loader2,
  Minus,
  MoreHorizontal,
  Pencil,
  SearchCode,
  RefreshCw,
  Share2,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import Link from "next/link";
import * as React from "react";
import toast from "react-hot-toast";
import { Toaster } from "@/components/ui/toaster";

import { buildModuleUrl, updateShellUrl, urlWithParams } from "@/components/shell/navigation";
import type { DriveSubview } from "@/components/shell/types";
import { Badge } from "@/components/ui/badge";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { canPreviewDriveRow, DRIVE_LIST_GRID_CLASS, DriveAccessBadge, driveKindTintFor, DriveRowIcon, formatDriveBytes, formatDriveDisplayName, formatRelative, hasDraggedFiles, showsDriveAccess } from "@/components/drive/drive-display";
import { DrivePreviewDialog } from "@/components/drive/drive-preview-dialog";
import { DriveShareDialog } from "@/components/drive/drive-share-dialog";
import { DRIVE_FILES_LABEL, localDriveNeedsCloud } from "@/components/drive/local-drive";
import { LocalDriveGate, LocalShareDialog } from "@/components/drive/local-drive-gate";
import { AgentFilesPage } from "@/components/drive/agent-files-page";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { DriveMoveDialog, DriveStoragePage } from "@/components/drive/drive-pages-extra";
import { useDriveActions, useDriveListing } from "@/components/drive/use-drive";
import { MAX_UPLOAD_FILES_PER_BATCH } from "@/lib/drive/limits";
import type { DriveObjectRow } from "@/lib/supabase/types";
import { isLocalEdition } from "@/lib/local-edition";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";


function DriveCheckbox({
  checked,
  indeterminate,
  onChange,
  ariaLabel,
  className,
}: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? "mixed" : checked}
      aria-label={ariaLabel}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors",
        checked || indeterminate
          ? "border-sidebar-primary bg-sidebar-primary text-sidebar-primary-foreground"
          : "border-muted-foreground/40 bg-background hover:border-muted-foreground",
        className,
      )}
    >
      {indeterminate ? (
        <Minus className="size-3" />
      ) : checked ? (
        <Check className="size-3" />
      ) : null}
    </button>
  );
}

function DriveErrorBanner({ error, onRetry }: { error: string; onRetry: () => void }) {
  const t = useT();
  const normalized = error.trim().toLowerCase();
  const isFolderNotFound = normalized === "folder not found";
  const isSharingNotReady =
    normalized.includes("drive sharing is not ready") ||
    normalized.includes("drive_folder_shares") ||
    normalized.includes("database migrations");
  const isServerError = normalized.startsWith("http 5") || normalized.includes("server");
  const title = isFolderNotFound
    ? t("Folder not found")
    : isSharingNotReady
      ? t("Drive sharing needs a database update")
    : t("Could not load this folder");
  const detail = isFolderNotFound
    ? t("This folder may have been moved, deleted, or you no longer have access.")
    : isSharingNotReady
      ? t("Apply the latest database migrations, then retry this view.")
      : isServerError
        ? t("Drive hit a temporary server error. Please retry in a moment.")
        : t("Drive error: {error}", { error });

  return (
    <div className="flex items-start gap-3 rounded-xl border border-amber-500/25 bg-card/95 p-3 text-sm shadow-sm">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 text-amber-700 ring-1 ring-amber-500/20 dark:text-amber-300">
        <AlertTriangle className="size-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="font-medium text-foreground">{title}</div>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          {detail}
        </p>
        {!isFolderNotFound && !isSharingNotReady && !isServerError ? (
          <code className="mt-2 inline-flex max-w-full rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
            {error}
          </code>
        ) : null}
      </div>
      <Button
        size="sm"
        variant="outline"
        className="h-8 shrink-0 gap-1.5"
        onClick={onRetry}
      >
        <RefreshCw className="size-3" />
        {t("Retry")}
      </Button>
    </div>
  );
}

function describeDriveError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export function DrivePage({
  subview,
  searchParams,
  fileAgentSlug = null,
  onOpenFileAgent,
}: {
  subview: DriveSubview;
  searchParams?: URLSearchParams;
  /** The agent whose files are open (from the address); null = every agent's. */
  fileAgentSlug?: string | null;
  onOpenFileAgent?: (agentSlug: string | null) => void;
}) {
  if (subview === "agent-files") {
    return <AgentFilesPage agentSlug={fileAgentSlug} onOpenAgent={onOpenFileAgent} />;
  }
  if (subview === "trash") return <DriveBrowser subview={subview} searchParams={searchParams} />;

  const navigation = <DriveFileNavigation subview={subview} />;
  if (subview === "storage" || (isLocalEdition() && localDriveNeedsCloud(subview))) {
    return (
      <>
        <div className="shrink-0 border-b px-4 py-3">{navigation}</div>
        {subview === "storage" ? <DriveStoragePage /> : (
          <LocalDriveGate>
            <DriveBrowser subview={subview} searchParams={searchParams} />
          </LocalDriveGate>
        )}
      </>
    );
  }
  return <DriveBrowser key={subview} subview={subview} searchParams={searchParams} rootNavigation={navigation} />;
}

function DriveFileNavigation({ subview }: { subview: "files" | "shared" | "storage" }) {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const tabs = [
    { view: "files", route: "files", label: "Files" },
    { view: "shared", route: "Shared with me", label: isLocalEdition() ? "Sharing" : "Shared with me" },
    { view: "storage", route: "Storage", label: "Storage usage" },
  ] as const;
  return (
    <nav aria-label={t(DRIVE_FILES_LABEL)} className="inline-flex max-w-full shrink-0 items-center gap-0.5 overflow-x-auto rounded-lg bg-muted p-1">
      {tabs.map(({ view, route, label }) => {
        const href = workspaceSlug ? buildModuleUrl(workspaceSlug, "drive", route) : buildModuleUrl("drive", route);
        return (
          <Link
            key={view}
            href={href}
            prefetch={false}
            onNavigate={(event) => {
              event.preventDefault();
              updateShellUrl(href);
            }}
            aria-current={subview === view ? "page" : undefined}
            className="inline-flex h-6 shrink-0 items-center justify-center rounded-md px-2.5 text-[0.8125rem] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring aria-[current=page]:bg-background aria-[current=page]:text-foreground aria-[current=page]:shadow-sm"
          >
            {t(label)}
          </Link>
        );
      })}
    </nav>
  );
}

function DriveBrowser({
  subview,
  searchParams,
  rootNavigation,
}: {
  subview: "files" | "shared" | "trash";
  searchParams?: URLSearchParams;
  rootNavigation?: React.ReactNode;
}) {
  const t = useT();
  const isTrash = subview === "trash";
  const isShared = subview === "shared";
  const parentId = !isTrash ? searchParams?.get("folder") ?? null : null;
  const routeObjectId = !isTrash ? searchParams?.get("object") ?? null : null;
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(() => new Set());
  // The file search lives in the shell header (DriveSearch) and round-trips
  // through the URL's `?q=` param, so a query survives reloads and deep links.
  const query = searchParams?.get("q") ?? "";
  const openFolder = React.useCallback((id: string | null) => {
    const params = new URLSearchParams(window.location.search);
    params.delete("q");
    params.delete("object");
    if (id) params.set("folder", id);
    else params.delete("folder");
    updateShellUrl(urlWithParams(window.location.pathname, params));
  }, []);
  const [renameId, setRenameId] = React.useState<string | null>(null);
  const [renameValue, setRenameValue] = React.useState("");
  const [moveTargetId, setMoveTargetId] = React.useState<string | null>(null);
  const [shareTarget, setShareTarget] = React.useState<DriveObjectRow | null>(null);
  const [previewRow, setPreviewRow] = React.useState<DriveObjectRow | null>(null);
  const [permanentDeleteIds, setPermanentDeleteIds] = React.useState<string[] | null>(null);
  const [deletingPermanent, setDeletingPermanent] = React.useState(false);
  // Ids currently being trashed / restored / permanently deleted. Drives the
  // per-row spinner so a bulk operation (e.g. deleting 30 files) is visibly in
  // progress instead of looking frozen until the whole batch finishes.
  const [deletingIds, setDeletingIds] = React.useState<Set<string>>(() => new Set());
  const [createFolderOpen, setCreateFolderOpen] = React.useState(false);
  const [createFolderName, setCreateFolderName] = React.useState("");
  const [creatingFolder, setCreatingFolder] = React.useState(false);
  const [dragOverUploadZone, setDragOverUploadZone] = React.useState(false);

  React.useEffect(() => {
    setSelectedIds(new Set());
    setRenameId(null);
    setMoveTargetId(null);
    setShareTarget(null);
    setPreviewRow(null);
    setCreateFolderOpen(false);
    setCreateFolderName("");
  }, [parentId, routeObjectId, subview]);

  const listingMode = React.useMemo(
    () =>
      isTrash
        ? ({ kind: "trash" as const })
        : isShared && parentId === null
          ? ({ kind: "shared" as const })
        : ({ kind: "folder" as const, parentId }),
    [isShared, isTrash, parentId],
  );
  const { data, loading, error, refresh, prefetch } = useDriveListing(listingMode);
  const actions = useDriveActions();

  const breadcrumb = data?.breadcrumb ?? [];
  const rows = React.useMemo(() => {
    const all = data?.rows ?? [];
    if (!query.trim()) return all;
    const q = query.trim().toLowerCase();
    return all.filter((r) => r.filename.toLowerCase().includes(q));
  }, [data, query]);

  // Writes are gated by subview and by the current folder: a workspace owner
  // browsing into a member's folder gets a read-only (`folderWritable: false`)
  // listing, so Upload / New folder / row mutations are hidden there.
  const folderWritable = data?.folderWritable ?? true;
  const canWrite = !isTrash && !isShared && folderWritable;

  // Workspace-owner view: rows owned by another member are read-only and
  // badged with the owner's name. `viewerUserId`/`owners` are only populated
  // by the listing API for the workspace owner.
  const viewerUserId = data?.viewerUserId ?? null;
  const owners = data?.owners ?? null;
  const isForeignRow = React.useCallback(
    (row: DriveObjectRow) =>
      Boolean(viewerUserId && row.owner_user_id && row.owner_user_id !== viewerUserId),
    [viewerUserId],
  );
  const ownerLabelFor = React.useCallback(
    (row: DriveObjectRow): string | null => {
      if (!isForeignRow(row) || !row.owner_user_id) return null;
      const info = owners?.[row.owner_user_id];
      return info?.name || info?.email || t("Member");
    },
    [isForeignRow, owners, t],
  );

  // All rows are selectable (including a member's files — a workspace owner can
  // bulk-download them). Mutating actions stay gated below: Move / Trash act on
  // own (non-foreign) rows only, since a member's files are read-only here.
  const selectableRows = rows;
  const allSelected =
    selectableRows.length > 0 && selectableRows.every((r) => selectedIds.has(r.id));
  const someSelected = selectableRows.some((r) => selectedIds.has(r.id));

  // Of the current selection: own rows drive Move/Trash; ready files (own or a
  // member's) drive the bulk Download.
  const ownSelectedIds = React.useMemo(
    () =>
      rows.filter((r) => selectedIds.has(r.id) && !isForeignRow(r)).map((r) => r.id),
    [rows, selectedIds, isForeignRow],
  );
  const downloadableSelected = React.useMemo(
    () =>
      rows
        .filter((r) => selectedIds.has(r.id) && r.kind === "file" && r.status === "ready")
        .map((r) => ({ id: r.id, filename: r.filename })),
    [rows, selectedIds],
  );

  const onPrefetchFolder = React.useCallback(
    (row: DriveObjectRow) => {
      if (isTrash || row.kind !== "folder") return;
      void prefetch({ kind: "folder", parentId: row.id });
    },
    [isTrash, prefetch],
  );

  const onOpenRow = React.useCallback(
    (row: DriveObjectRow) => {
      if (!isTrash && row.kind === "folder") {
        openFolder(row.id);
        return;
      }
      if (canPreviewDriveRow(row)) setPreviewRow(row);
    },
    [isTrash, openFolder],
  );

  const onUploadInput = React.useCallback(
    async (files: FileList | null) => {
      if (!canWrite) return;
      if (!files || files.length === 0) return;
      if (files.length > MAX_UPLOAD_FILES_PER_BATCH) {
        toast.error(t("You can upload up to {max} files at once.", {
          max: MAX_UPLOAD_FILES_PER_BATCH,
        }));
        return;
      }
      const toastId = toast.loading(t("Uploading {count} file(s)…", { count: files.length }));
      try {
        const result = await actions.uploadFiles(files, parentId);
        if (result.objects.length === files.length) {
          toast.success(t("Uploaded {count} file(s)", { count: result.objects.length }), { id: toastId });
        } else {
          const firstFailure = result.failures[0];
          toast.error(
            firstFailure
              ? t("Upload failed: {error}", { error: firstFailure.error })
              : t("{uploaded}/{total} uploaded; check console for failures", {
              uploaded: result.objects.length,
              total: files.length,
            }),
            { id: toastId },
          );
        }
      } catch (err) {
        toast.error(t("Upload failed: {error}", { error: describeDriveError(err) }), { id: toastId });
      }
    },
    [actions, canWrite, parentId, t],
  );

  const uploadDropHandlers = React.useMemo(
    () => ({
      onDragEnter: (e: React.DragEvent<HTMLDivElement>) => {
        if (!canWrite || !hasDraggedFiles(e.dataTransfer)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "copy";
        setDragOverUploadZone(true);
      },
      onDragOver: (e: React.DragEvent<HTMLDivElement>) => {
        if (!canWrite || !hasDraggedFiles(e.dataTransfer)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "copy";
        setDragOverUploadZone(true);
      },
      onDragLeave: (e: React.DragEvent<HTMLDivElement>) => {
        if (!canWrite) return;
        const nextTarget = e.relatedTarget;
        if (nextTarget instanceof Node && e.currentTarget.contains(nextTarget)) return;
        setDragOverUploadZone(false);
      },
      onDrop: (e: React.DragEvent<HTMLDivElement>) => {
        if (!canWrite) return;
        e.preventDefault();
        e.stopPropagation();
        setDragOverUploadZone(false);
        const files = e.dataTransfer.files;
        if (files.length > 0) void onUploadInput(files);
      },
    }),
    [canWrite, onUploadInput],
  );

  const onCreateFolder = React.useCallback(async () => {
    if (!canWrite) return;
    const name = createFolderName.trim();
    if (!name || creatingFolder) return;
    setCreatingFolder(true);
    const toastId = toast.loading(t("Creating folder…"));
    try {
      await actions.createFolder(name, parentId);
      toast.success(t("Folder created"), { id: toastId });
      setCreateFolderOpen(false);
      setCreateFolderName("");
    } catch (err) {
      toast.error(t("Folder failed: {error}", { error: describeDriveError(err) }), { id: toastId });
    } finally {
      setCreatingFolder(false);
    }
  }, [actions, canWrite, createFolderName, creatingFolder, parentId, t]);

  const onSubmitRename = React.useCallback(
    async (id: string) => {
      const next = renameValue.trim();
      setRenameId(null);
      if (!next) return;
      const row = rows.find((r) => r.id === id);
      if (!row || row.filename === next) return;
      const toastId = toast.loading(t("Renaming…"));
      try {
        await actions.rename(id, next);
        toast.success(t("Renamed"), { id: toastId });
      } catch (err) {
        toast.error(t("Rename failed: {error}", { error: describeDriveError(err) }), { id: toastId });
      }
    },
    [actions, renameValue, rows, t],
  );

  const onTrash = React.useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return;
      const total = ids.length;
      setDeletingIds(new Set(ids));
      const toastId = toast.loading(t("Moving {count} item(s) to trash…", { count: total }));
      try {
        let done = 0;
        for (const id of ids) {
          await actions.trash(id);
          done += 1;
          if (done < total) {
            toast.loading(t("Moving to trash… {done}/{total}", { done, total }), { id: toastId });
          }
        }
        toast.success(t("Moved to trash"), { id: toastId });
        setSelectedIds(new Set());
      } catch (err) {
        toast.error(t("Trash failed: {error}", { error: describeDriveError(err) }), { id: toastId });
      } finally {
        setDeletingIds(new Set());
      }
    },
    [actions, t],
  );

  const onRestore = React.useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return;
      const total = ids.length;
      setDeletingIds(new Set(ids));
      const toastId = toast.loading(t("Restoring {count} item(s)…", { count: total }));
      try {
        let done = 0;
        for (const id of ids) {
          await actions.restore(id);
          done += 1;
          if (done < total) {
            toast.loading(t("Restoring… {done}/{total}", { done, total }), { id: toastId });
          }
        }
        toast.success(t("Restored"), { id: toastId });
        setSelectedIds(new Set());
      } catch (err) {
        toast.error(t("Restore failed: {error}", { error: describeDriveError(err) }), { id: toastId });
      } finally {
        setDeletingIds(new Set());
      }
    },
    [actions, t],
  );

  const onDeletePermanent = React.useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return;
      const total = ids.length;
      setDeletingPermanent(true);
      setDeletingIds(new Set(ids));
      const toastId = toast.loading(t("Deleting…"));
      try {
        let done = 0;
        for (const id of ids) {
          await actions.deletePermanent(id);
          done += 1;
          if (done < total) {
            toast.loading(t("Deleting… {done}/{total}", { done, total }), { id: toastId });
          }
        }
        toast.success(t("Deleted"), { id: toastId });
        setSelectedIds(new Set());
        setPermanentDeleteIds(null);
      } catch (err) {
        toast.error(t("Delete failed: {error}", { error: describeDriveError(err) }), { id: toastId });
      } finally {
        setDeletingPermanent(false);
        setDeletingIds(new Set());
      }
    },
    [actions, t],
  );

  const onDownload = React.useCallback(
    async (id: string, filename: string) => {
      const toastId = toast.loading(t("Preparing download…"));
      try {
        const url = await actions.getDownloadUrl(id);
        toast.dismiss(toastId);
        const a = document.createElement("a");
        a.href = url;
        a.rel = "noopener";
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } catch (err) {
        toast.error(t("Download failed: {error}", { error: describeDriveError(err) }), { id: toastId });
      }
    },
    [actions, t],
  );

  // Bulk download: zip the selected files server-side. A single file skips the
  // archive and downloads directly (nicer filename, no wrapper folder).
  const onBulkDownload = React.useCallback(
    async (files: Array<{ id: string; filename: string }>) => {
      if (files.length === 0) return;
      if (files.length === 1) {
        await onDownload(files[0].id, files[0].filename);
        return;
      }
      const toastId = toast.loading(t("Preparing download…"));
      try {
        const blob = await actions.getDownloadZip(files.map((f) => f.id));
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.rel = "noopener";
        a.download = `drive-${files.length}-files.zip`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        toast.dismiss(toastId);
      } catch (err) {
        toast.error(t("Download failed: {error}", { error: describeDriveError(err) }), { id: toastId });
      }
    },
    [actions, onDownload, t],
  );

  const onMove = React.useCallback(
    async (ids: string[], targetId: string | null) => {
      if (ids.length === 0) return;
      const toastId = toast.loading(t("Moving {count} item(s)…", { count: ids.length }));
      try {
        for (const id of ids) await actions.move(id, targetId);
        toast.success(t("Moved"), { id: toastId });
        setSelectedIds(new Set());
        setMoveTargetId(null);
      } catch (err) {
        toast.error(t("Move failed: {error}", { error: describeDriveError(err) }), { id: toastId });
      }
    },
    [actions, t],
  );

  const fileInputRef = React.useRef<HTMLInputElement>(null);

  return (
    <div className="@container/agent flex min-h-0 flex-1 flex-col">
      <Toaster toastOptions={{ duration: 4000 }} />
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-3 border-b px-4 py-3">
        {!parentId && rootNavigation ? rootNavigation : (
          <Breadcrumb className="min-w-0 max-w-full @3xl:max-w-[45%]">
            {/* Override the default `flex-wrap` on BreadcrumbList so long
              * paths don't jump onto a second line at the @2xl row layout —
              * the second-line crumbs were visually colliding with the
              * search + buttons row on narrow agent containers. Items
              * shrink and truncate horizontally instead. */}
            <BreadcrumbList className="flex-nowrap overflow-hidden">
              <BreadcrumbItem className="min-w-0 shrink-0">
                <button
                  type="button"
                  onClick={() => (isTrash ? null : openFolder(null))}
                  onFocus={() =>
                    !isTrash &&
                    void prefetch(
                      isShared ? { kind: "shared" } : { kind: "folder", parentId: null },
                    )
                  }
                  onMouseEnter={() =>
                    !isTrash &&
                    void prefetch(
                      isShared ? { kind: "shared" } : { kind: "folder", parentId: null },
                    )
                  }
                  className="flex min-w-0 shrink-0 items-center gap-1.5 text-sm hover:text-foreground"
                >
                  {isShared ? (
                    <Users className="size-3.5 shrink-0" />
                  ) : (
                    <HardDrive className="size-3.5 shrink-0" />
                  )}
                  <span className="truncate">
                    {isTrash
                      ? t("Trash")
                      : isShared
                        ? t("Shared with me")
                        : t(DRIVE_FILES_LABEL)}
                  </span>
                </button>
              </BreadcrumbItem>
              {!isTrash &&
                breadcrumb.map((crumb, idx) => {
                  const isLast = idx === breadcrumb.length - 1;
                  return (
                    <React.Fragment key={crumb.id}>
                      <BreadcrumbSeparator className="shrink-0">
                        <ChevronRight className="size-3" />
                      </BreadcrumbSeparator>
                      <BreadcrumbItem className="min-w-0">
                        {isLast ? (
                          <BreadcrumbPage className="min-w-0 max-w-[10rem] truncate @3xl:max-w-[18rem] @4xl:max-w-[24rem]">
                            {formatDriveDisplayName(crumb.filename, t)}
                          </BreadcrumbPage>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openFolder(crumb.id)}
                            onFocus={() => void prefetch({ kind: "folder", parentId: crumb.id })}
                            onMouseEnter={() => void prefetch({ kind: "folder", parentId: crumb.id })}
                            className="block min-w-0 max-w-[8rem] truncate text-sm transition-colors hover:text-foreground @3xl:max-w-[18rem] @4xl:max-w-[24rem]"
                          >
                            {formatDriveDisplayName(crumb.filename, t)}
                          </button>
                        )}
                      </BreadcrumbItem>
                    </React.Fragment>
                  );
                })}
            </BreadcrumbList>
          </Breadcrumb>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {canWrite && (
            <>
              <Button
                size="sm"
                variant="outline"
                className="size-8 gap-1.5 px-0 @max-xl:w-auto @max-xl:px-2.5 @3xl:w-auto @3xl:px-2.5"
                aria-label={t("New folder")}
                title={t("New folder")}
                onClick={() => setCreateFolderOpen(true)}
              >
                <FolderPlus className="size-3.5" />
                <span className="hidden @max-xl:inline @3xl:inline">{t("New folder")}</span>
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  void onUploadInput(e.target.files);
                  e.target.value = "";
                }}
              />
              <Button
                size="sm"
                className="h-8 gap-1.5"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="size-3.5" /> {t("Upload")}
              </Button>
            </>
          )}
          <Button
            size="icon"
            variant="ghost"
            aria-label={t("Refresh")}
            title={t("Refresh")}
            onClick={() => void refresh()}
          >
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          </Button>
        </div>
      </div>

      <div
        className="relative flex min-h-0 flex-1 flex-col"
        {...uploadDropHandlers}
      >
        {error && (
          <div className="px-4 pt-3">
            <DriveErrorBanner error={error} onRetry={() => void refresh()} />
          </div>
        )}

        {selectedIds.size > 0 && (
          <div className="flex items-center gap-2 border-b bg-muted/30 px-4 py-2 text-xs">
            <DriveCheckbox
              checked={allSelected}
              indeterminate={!allSelected && someSelected}
              ariaLabel={t("Toggle all")}
              onChange={(next) => {
                setSelectedIds(next ? new Set(selectableRows.map((r) => r.id)) : new Set());
              }}
            />
            <span className="font-medium">
              {t("{count} selected", { count: selectedIds.size })}
            </span>
            <div className="ml-auto flex items-center gap-1.5">
              {!isTrash && downloadableSelected.length > 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1.5"
                  onClick={() => void onBulkDownload(downloadableSelected)}
                >
                  <Download className="size-3.5" /> {t("Download")}
                </Button>
              )}
              {canWrite && ownSelectedIds.length > 0 && (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1.5"
                    onClick={() => setMoveTargetId(ownSelectedIds[0] ?? null)}
                  >
                    <FolderOpen className="size-3.5" /> {t("Move")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1.5 text-rose-600 dark:text-rose-400"
                    onClick={() => void onTrash(ownSelectedIds)}
                  >
                    <Trash2 className="size-3.5" /> {t("Move to trash")}
                  </Button>
                </>
              )}
              {isTrash && (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1.5"
                    onClick={() => void onRestore(Array.from(selectedIds))}
                  >
                    <RefreshCw className="size-3.5" /> {t("Restore")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1.5 text-rose-600 dark:text-rose-400"
                    onClick={() => setPermanentDeleteIds(Array.from(selectedIds))}
                  >
                    <Trash2 className="size-3.5" /> {t("Delete forever")}
                  </Button>
                </>
              )}
              <Button
                size="sm"
                variant="ghost"
                className="h-7"
                onClick={() => setSelectedIds(new Set())}
              >
                {t("Clear")}
              </Button>
            </div>
          </div>
        )}

        <div className={cn("grid items-center gap-2 border-b px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground", DRIVE_LIST_GRID_CLASS)}>
          <DriveCheckbox
            checked={allSelected}
            indeterminate={!allSelected && someSelected}
            ariaLabel="Toggle all"
            onChange={(next) =>
              setSelectedIds(next ? new Set(selectableRows.map((r) => r.id)) : new Set())
            }
          />
          <div className="whitespace-nowrap">{t("Name")}</div>
          <div className="hidden @4xl:block">{t("Size")}</div>
          {showsDriveAccess() ? <div className="max-md:hidden">{t("Access")}</div> : null}
          <div className="whitespace-nowrap">{isTrash ? t("Trashed") : t("Modified")}</div>
          <div />
        </div>

        <ScrollArea className="min-h-0 flex-1">
          {loading && (data?.rows ?? []).length === 0 ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-9 w-full" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <DriveEmptyView
              isTrash={isTrash}
              isShared={isShared}
              isSharedRoot={isShared && parentId === null}
              canWrite={canWrite}
              hasQuery={Boolean(query)}
              onUpload={() => fileInputRef.current?.click()}
              onCreateFolder={onCreateFolder}
            />
          ) : (
            <div className="divide-y">
              {rows.map((row) => {
                const isSelected = selectedIds.has(row.id);
                const isRenaming = renameId === row.id;
                const isRouteTarget = routeObjectId === row.id;
                const isDeleting = deletingIds.has(row.id);
                const foreign = isForeignRow(row);
                const ownerLabel = ownerLabelFor(row);
                return (
                  <div
                    key={row.id}
                    role="button"
                    tabIndex={0}
                    aria-label={row.kind === "folder" ? `Open ${row.filename}` : `Preview ${row.filename}`}
                    aria-busy={isDeleting || undefined}
                    className={cn(
                      "grid cursor-pointer items-center gap-2 px-4 py-2 text-sm focus-visible:bg-muted/30 focus-visible:outline-none",
                      DRIVE_LIST_GRID_CLASS,
                      isDeleting
                        ? "pointer-events-none opacity-50"
                        : isRouteTarget
                          ? "bg-emerald-500/10 ring-1 ring-inset ring-emerald-500/25"
                          : isSelected
                            ? "bg-muted/40"
                            : "hover:bg-muted/20",
                    )}
                    onClick={() => onOpenRow(row)}
                    onFocus={() => onPrefetchFolder(row)}
                    onMouseEnter={() => onPrefetchFolder(row)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onOpenRow(row);
                      }
                    }}
                  >
                    {isDeleting ? (
                      <Loader2 className="size-4 animate-spin text-muted-foreground" />
                    ) : (
                      // Member-owned rows are selectable too — for bulk download.
                      // Move/Trash stay gated to own rows in the toolbar above.
                      <DriveCheckbox
                        checked={isSelected}
                        ariaLabel={`Select ${row.filename}`}
                        onChange={(next) =>
                          setSelectedIds((prev) => {
                            const out = new Set(prev);
                            if (next) out.add(row.id);
                            else out.delete(row.id);
                            return out;
                          })
                        }
                      />
                    )}
                    <button
                      type="button"
                      className="flex min-w-0 items-center gap-2 text-left"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenRow(row);
                      }}
                      onFocus={() => onPrefetchFolder(row)}
                      onMouseEnter={() => onPrefetchFolder(row)}
                    >
                      <DriveRowIcon
                        row={row}
                        className={cn("size-4 shrink-0", driveKindTintFor(row))}
                      />
                      {isRenaming ? (
                        <Input
                          autoFocus
                          value={renameValue}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === "Enter") void onSubmitRename(row.id);
                            if (e.key === "Escape") setRenameId(null);
                          }}
                          onBlur={() => void onSubmitRename(row.id)}
                          className="h-7 text-xs"
                        />
                      ) : (
                        <span className="truncate font-medium">
                          {formatDriveDisplayName(row.filename, t)}
                        </span>
                      )}
                      {row.status === "pending" && (
                        <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                          pending
                        </Badge>
                      )}
                      {row.status === "failed" && (
                        <Badge variant="destructive" className="h-4 px-1.5 text-[10px]">
                          failed
                        </Badge>
                      )}
                    </button>
                    <div className="hidden text-xs tabular-nums text-muted-foreground @4xl:block">
                      {row.kind === "folder" ? "—" : formatDriveBytes(row.size_bytes)}
                    </div>
                    {showsDriveAccess() ? (
                      <div className="min-w-0 max-md:hidden">
                        <DriveAccessBadge shared={isShared} ownerLabel={ownerLabel} />
                      </div>
                    ) : null}
                    <div className="truncate text-xs text-muted-foreground">
                      {isTrash
                        ? formatRelative(row.trashed_at, t)
                        : formatRelative(row.updated_at, t)}
                    </div>
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            size="icon"
                            variant="ghost"
                            className="size-7"
                            aria-label="Row actions"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <MoreHorizontal className="size-3.5" />
                          </Button>
                        }
                      />
                      <DropdownMenuPortal>
                        <DropdownMenuContent align="end" className="w-48">
                          {!isTrash && row.kind === "folder" && (
                            <DropdownMenuItem
                              onFocus={() => onPrefetchFolder(row)}
                              onMouseEnter={() => onPrefetchFolder(row)}
                              onClick={() => openFolder(row.id)}
                            >
                              <FolderOpen className="size-3.5" /> {t("Open")}
                            </DropdownMenuItem>
                          )}
                          {row.kind === "file" && row.status === "ready" && (
                            <>
                              <DropdownMenuItem onClick={() => setPreviewRow(row)}>
                                <SearchCode className="size-3.5" /> {t("Preview")}
                              </DropdownMenuItem>
                              {!isTrash && (
                                <DropdownMenuItem
                                  onClick={() => void onDownload(row.id, row.filename)}
                                >
                                  <Download className="size-3.5" /> {t("Download")}
                                </DropdownMenuItem>
                              )}
                            </>
                          )}
                          {canWrite && !foreign && (
                            <>
                              {row.kind === "folder" && (
                                <DropdownMenuItem onClick={() => setShareTarget(row)}>
                                  <Share2 className="size-3.5" /> {t("Share")}
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuItem
                                onClick={() => {
                                  setRenameId(row.id);
                                  setRenameValue(row.filename);
                                }}
                              >
                                <Pencil className="size-3.5" /> {t("Rename")}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onClick={() => setMoveTargetId(row.id)}
                              >
                                <FolderOpen className="size-3.5" /> {t("Move…")}
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                onClick={() => void onTrash([row.id])}
                                className="text-rose-600 dark:text-rose-400"
                              >
                                <Trash2 className="size-3.5" /> {t("Move to trash")}
                              </DropdownMenuItem>
                            </>
                          )}
                          {isTrash && (
                            <>
                              <DropdownMenuItem onClick={() => void onRestore([row.id])}>
                                <RefreshCw className="size-3.5" /> {t("Restore")}
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                onClick={() => setPermanentDeleteIds([row.id])}
                                className="text-rose-600 dark:text-rose-400"
                              >
                                <Trash2 className="size-3.5" /> {t("Delete forever")}
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenuPortal>
                    </DropdownMenu>
                  </div>
                );
              })}
            </div>
          )}
        </ScrollArea>
        {dragOverUploadZone && canWrite ? (
          <div className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-sidebar-primary bg-background/80 backdrop-blur-sm">
            <div className="rounded-lg border bg-background/95 px-5 py-4 text-center shadow-lg">
              <Upload className="mx-auto mb-2 size-6 text-sidebar-primary" />
              <div className="text-sm font-medium">{t("Drop files to upload")}</div>
              <div className="mt-1 text-xs text-muted-foreground">
                {t("Files will be added to this folder.")}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {canWrite && moveTargetId !== null && (
        <DriveMoveDialog
          open
          sourceIds={
            selectedIds.has(moveTargetId)
              ? Array.from(selectedIds)
              : [moveTargetId]
          }
          currentParentId={parentId}
          onClose={() => setMoveTargetId(null)}
          onPick={(targetId) =>
            void onMove(
              selectedIds.has(moveTargetId)
                ? Array.from(selectedIds)
                : [moveTargetId],
              targetId,
            )
          }
        />
      )}
      <DrivePreviewDialog
        row={previewRow}
        open={previewRow !== null}
        onOpenChange={(open) => {
          if (!open) setPreviewRow(null);
        }}
        onDownload={(row) => void onDownload(row.id, row.filename)}
      />
      {/* Sharing is between people. A personal edition has one, so Share
          says where sharing lives instead of listing members. */}
      {isLocalEdition() ? (
        <LocalShareDialog
          open={shareTarget !== null}
          onOpenChange={(open) => {
            if (!open) setShareTarget(null);
          }}
        />
      ) : (
        <DriveShareDialog
          object={shareTarget}
          open={shareTarget !== null}
          onOpenChange={(open) => {
            if (!open) setShareTarget(null);
          }}
        />
      )}
      <Dialog
        open={createFolderOpen}
        onOpenChange={(open) => {
          if (creatingFolder) return;
          setCreateFolderOpen(open);
          if (!open) setCreateFolderName("");
        }}
      >
        <DialogContent className="max-w-md overflow-hidden p-0">
          <DialogHeader className="border-b bg-muted/25 px-5 py-4 pr-12">
            <div className="flex items-start gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border bg-background text-sky-600 shadow-sm dark:text-sky-400">
                <FolderPlus className="size-5" />
              </div>
              <div className="min-w-0">
                <DialogTitle>{t("New folder")}</DialogTitle>
                <DialogDescription className="mt-1 leading-5">
                  {t("Create a folder in the current Drive location.")}
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>
          <form
            className="space-y-0"
            onSubmit={(event) => {
              event.preventDefault();
              void onCreateFolder();
            }}
          >
            <div className="space-y-2 px-5 py-4">
              <label className="text-xs font-medium text-muted-foreground">
                {t("Folder name")}
              </label>
              <Input
                autoFocus
                value={createFolderName}
                onChange={(event) => setCreateFolderName(event.target.value)}
                placeholder={t("New folder name")}
                disabled={creatingFolder}
                className="h-10 rounded-lg text-sm"
              />
              <p className="text-[11px] leading-5 text-muted-foreground">
                {t("Choose a short, clear name. You can rename it later.")}
              </p>
            </div>
            <DialogFooter className="bg-muted/20">
              <Button
                type="button"
                variant="ghost"
                disabled={creatingFolder}
                onClick={() => {
                  setCreateFolderOpen(false);
                  setCreateFolderName("");
                }}
              >
                {t("Cancel")}
              </Button>
              <Button
                type="submit"
                disabled={!createFolderName.trim() || creatingFolder}
              >
                {creatingFolder ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <FolderPlus className="size-3.5" />
                )}
                {t("Create")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={permanentDeleteIds !== null}
        onOpenChange={(open) => {
          if (!open && !deletingPermanent) setPermanentDeleteIds(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("Delete forever?")}</DialogTitle>
            <DialogDescription>
              {t("Permanently delete {count} item(s)? This cannot be undone.", {
                count: permanentDeleteIds?.length ?? 0,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={deletingPermanent}
              onClick={() => setPermanentDeleteIds(null)}
            >
              {t("Cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deletingPermanent || !permanentDeleteIds}
              onClick={() =>
                permanentDeleteIds
                  ? void onDeletePermanent(permanentDeleteIds)
                  : undefined
              }
            >
              {deletingPermanent ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Trash2 className="size-3.5" />
              )}
              {t("Delete forever")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function DriveEmptyView({
  isTrash,
  isShared,
  isSharedRoot,
  canWrite,
  hasQuery,
  onUpload,
  onCreateFolder,
}: {
  isTrash: boolean;
  isShared: boolean;
  isSharedRoot: boolean;
  canWrite: boolean;
  hasQuery: boolean;
  onUpload: () => void;
  onCreateFolder: () => void;
}) {
  const t = useT();
  if (hasQuery) {
    return (
      <div className="flex h-full min-h-[160px] items-center justify-center p-8 text-center text-sm text-muted-foreground">
        {t("No matches.")}
      </div>
    );
  }
  if (isTrash) {
    return (
      <div className="flex h-full min-h-[160px] flex-col items-center justify-center gap-2 p-8 text-center">
        <Trash2 className="size-6 text-muted-foreground" />
        <div className="text-sm font-medium">{t("Trash is empty")}</div>
        <div className="max-w-sm text-xs text-muted-foreground">
          {t("Items you move to trash appear here. They're kept until you delete them forever.")}
        </div>
      </div>
    );
  }
  if (isShared) {
    return (
      <div className="flex h-full min-h-[160px] flex-col items-center justify-center gap-2 p-8 text-center">
        <Users className="size-6 text-muted-foreground" />
        <div className="text-sm font-medium">
          {isSharedRoot ? t("No shared folders yet") : t("This shared folder is empty")}
        </div>
        <div className="max-w-sm text-xs text-muted-foreground">
          {isSharedRoot
            ? t("Folders that agent computer members share with you will appear here.")
            : t("This is a view-only shared folder.")}
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-full min-h-[200px] flex-col items-center justify-center gap-3 p-8 text-center">
      <HardDrive className="size-7 text-muted-foreground" />
      <div className="text-sm font-medium">{t("This folder is empty")}</div>
      <div className="max-w-sm text-xs text-muted-foreground">
        {t("Drop files here or click Upload to add them to this folder.")}
      </div>
      {canWrite ? (
        <div className="mt-1 flex items-center gap-2">
          <Button size="sm" variant="outline" className="gap-1.5" onClick={onCreateFolder}>
            <FolderPlus className="size-3.5" /> {t("New folder")}
          </Button>
          <Button size="sm" className="gap-1.5" onClick={onUpload}>
            <Upload className="size-3.5" /> {t("Upload")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
