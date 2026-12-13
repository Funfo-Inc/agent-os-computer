"use client";

import { ExternalLink, Eye, X } from "lucide-react";
import * as React from "react";

import { DriveFileViewer } from "@/components/drive/drive-file-viewer";
import { Button } from "@/components/ui/button";
import { WorkspaceFileViewer } from "@/components/workspace-preview/viewer";
import {
  useWorkspaceSlug,
  workspaceApiPath,
  workspacePath,
} from "@/lib/api/workspace-fetch";
import { useWorkspaceFetchContext } from "@/lib/api/workspace-fetch-context";
import { useT } from "@/lib/i18n";
import type { DriveObjectRow } from "@/lib/supabase/types";
import { cn } from "@/lib/utils";

/**
 * Look-before-you-attach preview for the composer's attachment popover —
 * shared by both source browsers (Drive and agent workspace).
 *
 * The preview is a SECOND COLUMN inside the same popover rather than a
 * modal: the popover lives inside CopilotKit's composer, whose event
 * handlers fight anything that steals focus (see the fence comment in
 * `attachment-source-popover.tsx`), and a nested dialog would also throw
 * away the multi-select the user has built up. Keeping the list mounted
 * beside the preview means ticks, filter text, and scroll position all
 * survive flipping through files.
 *
 * The host popover widens itself when a preview opens; when it still ends
 * up too narrow for two columns (small viewport, embedded chat) the
 * container query below drops the list and the preview takes the whole
 * width — which is why the preview header carries its own select toggle
 * and the browsers keep the "Attach (N)" footer OUTSIDE the split.
 */

export type AttachmentPreviewTarget =
  | {
      source: "drive";
      /** Stable identity of the previewed row — also the list highlight key. */
      key: string;
      name: string;
      /** Subtitle line (mime · size); Drive rows carry their own metadata. */
      meta?: string | null;
      row: DriveObjectRow;
    }
  | {
      source: "workspace";
      key: string;
      name: string;
      meta?: string | null;
      agentSlug: string;
      /** Server path under the agent root. */
      path: string;
      displayPath?: string;
    };

/**
 * List-plus-preview shell. `children` is the source browser's own header +
 * scrolling list; it keeps the full width until a preview opens.
 */
export function AttachmentPickerSplit({
  preview,
  children,
}: {
  preview: React.ReactNode | null;
  children: React.ReactNode;
}) {
  return (
    <div className="@container flex min-h-0 flex-1 overflow-hidden">
      <div
        className={cn(
          "flex min-h-0 flex-col",
          preview
            ? "w-[340px] shrink-0 border-r @max-[620px]:hidden"
            : "min-w-0 flex-1",
        )}
      >
        {children}
      </div>
      {preview ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">{preview}</div>
      ) : null}
    </div>
  );
}

export function AttachmentPreviewPane({
  target,
  onClose,
  action,
}: {
  target: AttachmentPreviewTarget;
  onClose: () => void;
  /** Source-specific select / "Added" control for the previewed file. */
  action?: React.ReactNode;
}) {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  // The embed authenticates with a per-request bearer, which a browser
  // navigation can't carry — so no new-tab link there.
  const inEmbed = Boolean(useWorkspaceFetchContext()?.getAuthHeaders);

  const newTabUrl = React.useMemo(() => {
    if (inEmbed) return null;
    if (target.source === "drive") {
      return workspaceApiPath(
        workspaceSlug,
        `/api/drive/objects/${encodeURIComponent(target.row.id)}/preview`,
      );
    }
    const search = new URLSearchParams();
    search.set("agent", target.agentSlug);
    search.set("path", target.path);
    search.set("name", target.name);
    if (target.displayPath && target.displayPath !== target.path) {
      search.set("displayPath", target.displayPath);
    }
    return workspacePath(workspaceSlug, `/workspace/preview?${search.toString()}`);
  }, [inEmbed, target, workspaceSlug]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b px-3 py-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{target.name}</div>
          {target.meta ? (
            <div className="truncate text-[11px] text-muted-foreground">
              {target.meta}
            </div>
          ) : null}
        </div>
        {action}
        {newTabUrl ? (
          <Button
            size="icon-sm"
            variant="ghost"
            nativeButton={false}
            render={
              <a
                href={newTabUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t("Open in new tab")}
                title={t("Open in new tab")}
              />
            }
          >
            <ExternalLink className="size-3.5" />
          </Button>
        ) : null}
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          onClick={onClose}
          aria-label={t("Close preview")}
          title={t("Close preview")}
        >
          <X className="size-3.5" />
        </Button>
      </div>
      {/* Keyed so switching files remounts the renderer instead of handing a
          docx / sheet renderer a new source on top of its old DOM. */}
      <div key={target.key} className="min-h-0 flex-1 overflow-hidden bg-muted/20">
        {target.source === "drive" ? (
          <DriveFileViewer row={target.row} />
        ) : (
          <WorkspaceFileViewer
            agentSlug={target.agentSlug}
            path={target.path}
            name={target.name}
            displayPath={target.displayPath}
          />
        )}
      </div>
    </div>
  );
}

/** Per-row "look at this file" button. Sits beside the row's select button. */
export function AttachmentPreviewButton({
  name,
  active,
  onClick,
}: {
  /** Previewed file's name — the row's select button carries no label. */
  name: string;
  active: boolean;
  onClick: () => void;
}) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={t("Preview {name}", { name })}
      title={t("Preview")}
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-md transition-colors",
        active
          ? "bg-sidebar-primary/15 text-sidebar-primary"
          : "text-muted-foreground/60 hover:bg-background hover:text-foreground",
      )}
    >
      <Eye className="size-3.5" />
    </button>
  );
}
