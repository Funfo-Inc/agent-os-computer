"use client";

import { Download, HardDrive } from "lucide-react";
import * as React from "react";

import { DriveFileViewer } from "@/components/drive/drive-file-viewer";
import {
  driveKindTintFor,
  DriveRowIcon,
  formatDriveBytes,
  formatRelative,
} from "@/components/drive/drive-display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useT } from "@/lib/i18n";
import type { DriveObjectRow } from "@/lib/supabase/types";
import { cn } from "@/lib/utils";

/**
 * 90vw × 90vh preview modal for Drive files — same generous viewport as
 * the workspace preview so PDFs, sheets, DOCX, markdown, and code files
 * are all comfortable to read without leaving the page. The renderer
 * surface itself is shared with `WorkspaceFileViewer` via `FileViewerCore`,
 * so the format support stays in sync across both surfaces.
 *
 * The footer keeps a Download button that uses the proper presigned-URL
 * flow rather than the streaming `/preview` endpoint — presigned downloads
 * are more reliable for large files.
 */
export function DrivePreviewDialog({
  row,
  open,
  onOpenChange,
  onDownload,
}: {
  row: DriveObjectRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDownload: (row: DriveObjectRow) => void;
}) {
  const t = useT();
  if (!row) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex h-[90vh] w-[90vw] max-w-[90vw] flex-col gap-0 overflow-hidden p-0"
        showCloseButton
      >
        <DialogHeader className="border-b px-5 py-4 pr-12">
          <div className="flex min-w-0 items-start gap-3">
            <DriveRowIcon
              row={row}
              className={cn("mt-0.5 size-4 shrink-0", driveKindTintFor(row))}
            />
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <Badge
                  variant="secondary"
                  className="shrink-0"
                  title={t("Files from your Drive — persist across threads")}
                >
                  <HardDrive /> {t("Drive")}
                </Badge>
                <DialogTitle className="truncate text-base">
                  {row.filename}
                </DialogTitle>
              </div>
              <DialogDescription className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                <span>{row.mime_type ?? t("Unknown type")}</span>
                <span>·</span>
                <span>{formatDriveBytes(row.size_bytes)}</span>
                <span>·</span>
                <span>
                  {t("Modified {when}", { when: formatRelative(row.updated_at, t) })}
                </span>
              </DialogDescription>
            </div>
            <div className="shrink-0">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onDownload(row)}
              >
                <Download className="size-3.5" /> {t("Download")}
              </Button>
            </div>
          </div>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-hidden bg-muted/20">
          {open ? <DriveFileViewer row={row} /> : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
