"use client";

import * as React from "react";
import { ClipboardCopy, Download, ExternalLink, Loader2 } from "lucide-react";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/button";
import { useWorkspaceApi, useWorkspaceSlug, workspaceApiPath } from "@/lib/api/workspace-fetch";
import { useWorkspaceFetchContext } from "@/lib/api/workspace-fetch-context";
import { useT } from "@/lib/i18n";
import { AddToDriveButton } from "./add-to-drive";
import { copyWorkspaceFileContents, isTextWorkspaceFile } from "./copy-contents";
import { ShareFileButton } from "./share-file";

/** Compact secondary actions leave the filename and Share as the focal points. */
export function FilePreviewActions({ agentSlug, path, name, newTabUrl, children }: {
  agentSlug: string; path: string; name: string; newTabUrl?: string; children?: React.ReactNode;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const inEmbed = Boolean(useWorkspaceFetchContext()?.getAuthHeaders);
  const [downloading, setDownloading] = React.useState(false);
  const downloadPath = `/api/workspace/file?${new URLSearchParams({ agent: agentSlug, path, mode: "download" })}`;
  const download = async () => {
    setDownloading(true);
    let url: string | null = null;
    try {
      const response = await apiFetch(downloadPath, { cache: "no-store" });
      if (!response.ok) throw new Error("download failed");
      url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url; anchor.download = name; document.body.appendChild(anchor); anchor.click(); anchor.remove();
    } catch { toast.error(t("Could not download this file.")); }
    finally { if (url) URL.revokeObjectURL(url); setDownloading(false); }
  };
  return (
    <div className="flex shrink-0 items-center gap-1">
      {isTextWorkspaceFile({ name, path }) && <Button size="icon-sm" variant="ghost" aria-label={t("Copy contents")} title={t("Copy contents")} onClick={() => void copyWorkspaceFileContents({ apiFetch, agentSlug, path, t })}><ClipboardCopy className="size-4" /></Button>}
      <AddToDriveButton agentSlug={agentSlug} path={path} name={name} compact />
      {!inEmbed && newTabUrl && <Button size="icon-sm" variant="ghost" nativeButton={false} render={<a href={newTabUrl} target="_blank" rel="noopener noreferrer" aria-label={t("Open in new tab")} title={t("Open in new tab")} />}><ExternalLink className="size-4" /></Button>}
      {inEmbed ? <Button size="icon-sm" variant="ghost" disabled={downloading} onClick={() => void download()} aria-label={t("Download")} title={t("Download")}>{downloading ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}</Button>
        : <Button size="icon-sm" variant="ghost" nativeButton={false} render={<a href={workspaceApiPath(workspaceSlug, downloadPath)} target="_blank" rel="noopener noreferrer" aria-label={t("Download")} title={t("Download")} />}><Download className="size-4" /></Button>}
      {children}
      <span className="mx-1 h-5 w-px bg-border" aria-hidden />
      <ShareFileButton key={`${workspaceSlug}:${agentSlug}:${path}`} agentSlug={agentSlug} path={path} />
    </div>
  );
}
