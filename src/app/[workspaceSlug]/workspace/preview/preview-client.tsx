"use client";

import { File, FolderTree } from "lucide-react";
import { Toaster } from "@/components/ui/toaster";
import { FilePreviewActions } from "@/components/workspace-preview/file-actions";
import { previewFolder } from "@/components/workspace-preview/modal";
import { WorkspaceFileViewer } from "@/components/workspace-preview/viewer";
import { useT } from "@/lib/i18n";

export function WorkspaceFilePreviewPageClient({ agentSlug, filePath, name, displayPath }: {
  agentSlug: string; filePath: string; name: string; displayPath: string; threadId?: string;
}) {
  const t = useT();
  return (
    <div className="flex h-dvh w-full flex-col bg-background">
      <Toaster toastOptions={{ duration: 4000 }} />
      <header className="flex shrink-0 flex-wrap items-center gap-3 border-b px-4 py-3 sm:flex-nowrap sm:px-6">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border bg-muted/40"><File className="size-5 text-muted-foreground" /></div>
        <div className="min-w-0 flex-1">
          <h1 className="line-clamp-2 break-words text-sm font-semibold" title={name}>{name}</h1>
          <p className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground" title={displayPath}><FolderTree className="size-3" />{t("Agent workspace")} / {previewFolder(displayPath)}</p>
        </div>
        {agentSlug && filePath && <div className="flex w-full justify-end sm:w-auto"><FilePreviewActions agentSlug={agentSlug} path={filePath} name={name} /></div>}
      </header>
      <div className="min-h-0 flex-1 overflow-hidden">
        {agentSlug && filePath ? <WorkspaceFileViewer agentSlug={agentSlug} path={filePath} name={name} displayPath={displayPath} />
          : <div className="flex h-full items-center justify-center px-6 text-sm text-muted-foreground">{t("Missing agent or path in the preview URL.")}</div>}
      </div>
    </div>
  );
}
