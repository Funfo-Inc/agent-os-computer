"use client";

import { FolderTree, Maximize2, Minimize2 } from "lucide-react";
import * as React from "react";
import { KIND_ICON } from "@/components/chat/file-card-shared";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useWorkspaceSlug, workspacePath } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import type { WorkspaceFileSelection } from "@/components/shell/types";
import { FilePreviewActions } from "./file-actions";
import { pickRenderer } from "./dispatch";
import { WorkspaceFileViewer } from "./viewer";

export function WorkspaceFilePreviewModal({ open, onClose, agentSlug, file, threadId }: {
  open: boolean; onClose: () => void; agentSlug?: string; file: WorkspaceFileSelection | null; threadId?: string;
}): React.ReactElement {
  const workspaceSlug = useWorkspaceSlug();
  const search = new URLSearchParams({ agent: agentSlug ?? "", path: file?.path ?? "", name: file?.name ?? "" });
  if (file?.displayPath && file.displayPath !== file.path) search.set("displayPath", file.displayPath);
  if (threadId) search.set("thread", threadId);
  return (
    <FilePreviewFrame open={open} onClose={onClose} name={file?.name ?? ""} path={file?.displayPath ?? file?.path ?? ""}
      actions={agentSlug && file ? <FilePreviewActions agentSlug={agentSlug} path={file.path} name={file.name} newTabUrl={workspacePath(workspaceSlug, `/workspace/preview?${search}`)} /> : null}>
      {open && agentSlug && file && <WorkspaceFileViewer key={`${agentSlug}:${file.path}`} agentSlug={agentSlug} path={file.path} name={file.name} displayPath={file.displayPath} />}
    </FilePreviewFrame>
  );
}

/** Shared dialog frame lets the development fixture exercise the real layout
 * without reading or publishing a member's files. */
export function FilePreviewFrame({ open, onClose, name, path, actions, children }: {
  open: boolean; onClose: () => void; name: string; path: string; actions: React.ReactNode; children: React.ReactNode;
}) {
  const t = useT();
  const [expanded, setExpanded] = React.useState(false);
  React.useEffect(() => { if (!open) setExpanded(false); }, [open]);
  const Icon = KIND_ICON[pickRenderer({ name, path })];
  const folder = previewFolder(path);
  return (
    <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }}>
      <DialogContent className={`flex flex-col gap-0 overflow-hidden p-0 ${expanded ? "h-[calc(100dvh-1.5rem)] w-[calc(100vw-1.5rem)] max-w-none" : "h-[92dvh] w-[94vw] max-w-[1600px]"}`}>
        <DialogHeader className="shrink-0 gap-3 border-b bg-background px-4 py-3 pr-12 sm:flex-row sm:items-center sm:gap-4 sm:px-5 sm:pr-12">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border/60 bg-muted/40 text-muted-foreground"><Icon className="size-5" /></div>
            <div className="min-w-0 flex-1">
              <DialogTitle className="line-clamp-2 break-words text-sm leading-snug font-semibold" title={name}>{name || t("File")}</DialogTitle>
              <DialogDescription className="mt-1 flex min-w-0 items-center gap-1.5 text-[11px]" title={path}><FolderTree className="size-3 shrink-0" /><span className="shrink-0 whitespace-nowrap">{t("Agent workspace")}</span>{folder && <><span aria-hidden>/</span><span className="truncate">{folder}</span></>}</DialogDescription>
            </div>
          </div>
          <div className="flex shrink-0 items-center justify-end gap-2">
            {actions}
            <Button size="icon-sm" variant="ghost" className="hidden md:inline-flex" aria-label={t(expanded ? "Restore size" : "Expand preview")} title={t(expanded ? "Restore size" : "Expand preview")} onClick={() => setExpanded(value => !value)}>{expanded ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}</Button>
          </div>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-hidden bg-muted/20">{children}</div>
      </DialogContent>
    </Dialog>
  );
}

/** Hide machine prefixes and thread UUIDs in the resting header; the full
 * source path remains available on hover. */
export function previewFolder(path: string): string {
  return path.split("/").filter(Boolean).slice(0, -1).filter(part => !/^[\da-f]{8}-[\da-f-]{27}$/i.test(part)).slice(-1).join("/");
}
