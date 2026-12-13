"use client";

import {
  Check,
  ChevronRight,
  FileText,
  Folder,
  Loader2,
  Search,
} from "lucide-react";
import * as React from "react";

import {
  AttachmentPickerSplit,
  AttachmentPreviewButton,
  AttachmentPreviewPane,
  type AttachmentPreviewTarget,
} from "@/components/chat/attachment-picker-preview";
import { formatBytes } from "@/components/chat/workspace-tree";
import { DRIVE_FILES_LABEL } from "@/components/drive/local-drive";
import { hideLocalOwnerAddress } from "@/components/drive/drive-display";
import type { ChatMessageAttachment } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import type { DriveObjectRow } from "@/lib/supabase/types";
import { cn } from "@/lib/utils";

/**
 * Drive file browser — layer 2 of the composer's attachment popover (see
 * `attachment-source-popover.tsx`). Selects existing `drive_objects` rows
 * and emits `ChatMessageAttachment`s.
 */

type DriveListingResponse = {
  rows: DriveObjectRow[];
  breadcrumb: Array<Pick<DriveObjectRow, "id" | "filename" | "parent_id">>;
};

function driveAttachmentStatusLabel(row: DriveObjectRow, t: (key: string) => string): string | null {
  if (row.kind !== "file" || row.status === "ready") return null;
  if (row.status === "pending") return t("Upload incomplete");
  if (row.status === "failed") return t("Upload failed");
  return row.status;
}

export function DriveAttachmentBrowser({
  selectedIds,
  onSelect,
  onDone,
  onPreviewOpenChange,
}: {
  /** Drive object ids already attached to the message draft (shown as "Added"). */
  selectedIds: Set<string>;
  onSelect: (attachment: ChatMessageAttachment) => void;
  /** Called after a clean attach run so the host popover can close. */
  onDone: () => void;
  /** Lets the host popover widen itself for the side-by-side preview. */
  onPreviewOpenChange?: (open: boolean) => void;
}) {
  const apiFetch = useWorkspaceApi();
  const t = useT();
  const [mode, setMode] = React.useState<"browse" | "recent">("recent");
  const [parentId, setParentId] = React.useState<string | null>(null);
  const [rows, setRows] = React.useState<DriveObjectRow[]>([]);
  const [breadcrumb, setBreadcrumb] = React.useState<DriveListingResponse["breadcrumb"]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // Files ticked in this session but not yet attached. Keyed by id, storing the
  // row so the selection survives navigating into other folders before the user
  // confirms with the footer button.
  const [pending, setPending] = React.useState<Map<string, DriveObjectRow>>(new Map());
  const [attaching, setAttaching] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const q = query.trim().toLowerCase();
  // The file being previewed beside the list, if any. Survives folder
  // navigation and filter edits — closing it is an explicit act.
  const [preview, setPreview] = React.useState<AttachmentPreviewTarget | null>(null);

  React.useEffect(() => {
    onPreviewOpenChange?.(preview !== null);
  }, [onPreviewOpenChange, preview]);

  React.useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const url = new URL("/api/drive/objects", window.location.origin);
        if (mode === "recent") {
          url.searchParams.set("recent", "true");
        } else if (parentId) {
          url.searchParams.set("parentId", parentId);
        }
        const res = await apiFetch(url, { cache: "no-store", signal: ctrl.signal });
        if (!res.ok) throw new Error(await res.text());
        const body = (await res.json()) as DriveListingResponse;
        setRows(body.rows ?? []);
        setBreadcrumb(body.breadcrumb ?? []);
      } catch (err) {
        if ((err as { name?: string } | null)?.name === "AbortError") return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    })();
    return () => ctrl.abort();
  }, [apiFetch, mode, parentId]);

  const togglePending = React.useCallback((row: DriveObjectRow) => {
    setPending((prev) => {
      const next = new Map(prev);
      if (next.has(row.id)) next.delete(row.id);
      else next.set(row.id, row);
      return next;
    });
  }, []);

  // Resolve the signed download URL for one row → a draft attachment. Mirrors
  // the single-file path the picker used before; the message send re-validates
  // each id server-side, so the URL is presentation-only.
  const resolveAttachment = React.useCallback(
    async (row: DriveObjectRow): Promise<ChatMessageAttachment> => {
      const res = await apiFetch(`/api/drive/objects/${encodeURIComponent(row.id)}/download`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error(await res.text());
      const body = (await res.json()) as { url?: string };
      return {
        driveObjectId: row.id,
        filename: row.filename,
        mimeType: row.mime_type ?? "application/octet-stream",
        sizeBytes: row.size_bytes,
        downloadUrl: body.url,
      };
    },
    [apiFetch],
  );

  const attachSelected = React.useCallback(async () => {
    const selected = Array.from(pending.values());
    if (selected.length === 0) return;
    setAttaching(true);
    setError(null);
    const results = await Promise.allSettled(selected.map((row) => resolveAttachment(row)));
    const failures: string[] = [];
    const stillPending = new Map<string, DriveObjectRow>();
    results.forEach((result, index) => {
      const row = selected[index]!;
      if (result.status === "fulfilled") {
        onSelect(result.value);
      } else {
        stillPending.set(row.id, row);
        failures.push(row.filename);
      }
    });
    setAttaching(false);
    if (failures.length > 0) {
      // Keep the failures ticked so the user can retry; close only on a clean run.
      setPending(stillPending);
      setError(t("Could not attach: {files}", { files: failures.join(", ") }));
      return;
    }
    setPending(new Map());
    onDone();
  }, [onDone, onSelect, pending, resolveAttachment, t]);

  const pendingCount = pending.size;
  const filteredRows = q
    ? rows.filter((row) => row.filename.toLowerCase().includes(q))
    : rows;

  const fileMeta = (row: DriveObjectRow) =>
    `${row.mime_type ?? "file"}${row.size_bytes != null ? ` · ${formatBytes(row.size_bytes)}` : ""}`;

  // Selecting from the preview header matters when the popover is too narrow
  // to show the list alongside it.
  const previewRow = preview?.source === "drive" ? preview.row : null;
  const previewNode = preview ? (
    <AttachmentPreviewPane
      target={preview}
      onClose={() => setPreview(null)}
      action={
        previewRow == null ? null : selectedIds.has(previewRow.id) ? (
          <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
            {t("Added")}
          </span>
        ) : (
          <Button
            type="button"
            size="sm"
            variant={pending.has(previewRow.id) ? "default" : "outline"}
            disabled={attaching}
            onClick={() => togglePending(previewRow)}
            className="shrink-0 gap-1"
          >
            <Check className="size-3.5" />
            {pending.has(previewRow.id) ? t("Selected") : t("Select file")}
          </Button>
        )
      }
    />
  ) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <AttachmentPickerSplit preview={previewNode}>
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
                mode === "browse"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
              onClick={() => {
                setMode("browse");
                setParentId(null);
              }}
            >
              {t(DRIVE_FILES_LABEL)}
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
          {mode === "browse" && breadcrumb.length > 0 ? (
            <div className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground">
              <button
                type="button"
                className="rounded px-1 py-0.5 hover:bg-muted hover:text-foreground"
                onClick={() => setParentId(null)}
              >
                {t(DRIVE_FILES_LABEL)}
              </button>
              {breadcrumb.map((crumb) => (
                <React.Fragment key={crumb.id}>
                  <ChevronRight className="size-3" />
                  <button
                    type="button"
                    className="max-w-32 truncate rounded px-1 py-0.5 hover:bg-muted hover:text-foreground"
                    onClick={() => setParentId(crumb.id)}
                  >
                    {hideLocalOwnerAddress(crumb.filename, t)}
                  </button>
                </React.Fragment>
              ))}
            </div>
          ) : null}
        </div>
        <ScrollArea className="min-h-0 flex-1">
          <div className="p-2">
            {loading && rows.length === 0 ? (
              <div className="space-y-2 p-2">
                {Array.from({ length: 6 }).map((_, index) => (
                  <Skeleton key={index} className="h-12 rounded-lg" />
                ))}
              </div>
            ) : error && rows.length === 0 ? (
              <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
                {error}
              </div>
            ) : filteredRows.length === 0 ? (
              <div className="p-6 text-center text-sm text-muted-foreground">
                {rows.length > 0
                  ? t("No matching files.")
                  : mode === "recent"
                    ? t("No recent files yet.")
                    : t("No files in this folder.")}
              </div>
            ) : (
              <div className="space-y-1">
                {filteredRows.map((row) => {
                  const isFolder = row.kind === "folder";
                  const isAdded = selectedIds.has(row.id);
                  const isPending = pending.has(row.id);
                  const canAttach = row.kind === "file" && row.status === "ready";
                  const statusLabel = driveAttachmentStatusLabel(row, t);
                  const selectable = isFolder || (canAttach && !isAdded);
                  // Readable files can be previewed even once they're attached.
                  const canPreview = row.kind === "file" && row.status === "ready";
                  const isPreviewing = preview?.key === row.id;
                  return (
                    <div
                      key={row.id}
                      className={cn(
                        "flex w-full items-center rounded-lg pr-1 transition-colors hover:bg-muted",
                        isPreviewing && "bg-muted ring-1 ring-inset ring-sidebar-primary/40",
                        isPending && "bg-sidebar-primary/10",
                        !selectable && "bg-muted/30",
                      )}
                    >
                      <button
                        type="button"
                        disabled={!selectable || attaching}
                        onClick={() => {
                          if (isFolder) {
                            setMode("browse");
                            setParentId(row.id);
                          } else {
                            togglePending(row);
                          }
                        }}
                        className={cn(
                          "flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2 text-left text-sm",
                          selectable || "cursor-not-allowed opacity-70",
                        )}
                      >
                        {isFolder ? (
                          <Folder className="size-4 shrink-0 text-sidebar-primary" />
                        ) : (
                          <FileText className="size-4 shrink-0 text-muted-foreground" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">{isFolder ? hideLocalOwnerAddress(row.filename, t) : row.filename}</div>
                          <div className="truncate text-[11px] text-muted-foreground">
                            {isFolder ? t("Folder") : fileMeta(row)}
                          </div>
                          {statusLabel ? (
                            <div className="mt-0.5 text-[11px] text-amber-600 dark:text-amber-300">
                              {statusLabel}
                            </div>
                          ) : null}
                        </div>
                        {isFolder ? (
                          <ChevronRight className="size-4 text-muted-foreground" />
                        ) : isAdded ? (
                          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                            {t("Added")}
                          </span>
                        ) : canAttach ? (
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
                        ) : (
                          <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-700 dark:text-amber-300">
                            {statusLabel ?? t("Unavailable")}
                          </span>
                        )}
                      </button>
                      {canPreview ? (
                        <AttachmentPreviewButton
                          name={row.filename}
                          active={isPreviewing}
                          onClick={() =>
                            setPreview(
                              isPreviewing
                                ? null
                                : {
                                    source: "drive",
                                    key: row.id,
                                    name: row.filename,
                                    meta: fileMeta(row),
                                    row,
                                  },
                            )
                          }
                        />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </ScrollArea>
      </AttachmentPickerSplit>
      {pendingCount > 0 ? (
        <div className="border-t px-3 py-2.5">
          {error ? (
            <p className="mb-2 text-[11px] text-destructive">{error}</p>
          ) : null}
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
