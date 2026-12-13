"use client";

import * as React from "react";

import { pickRenderer } from "@/components/workspace-preview/dispatch";
import {
  FileViewerCore,
  FileViewerErrorPanel,
  FileViewerLoading,
} from "@/components/workspace-preview/file-viewer-core";
import {
  useWorkspaceApi,
  useWorkspaceSlug,
  workspaceApiPath,
} from "@/lib/api/workspace-fetch";
import { useWorkspaceFetchContext } from "@/lib/api/workspace-fetch-context";
import { useT } from "@/lib/i18n";
import type { DriveObjectRow } from "@/lib/supabase/types";

/**
 * Rich preview for a Drive row. Mirrors `WorkspaceFileViewer` but sourced
 * from the Drive object endpoints rather than the agent workspace ones, so
 * the same renderer set (native-iframe PDF, docx-preview, SheetJS, shiki,
 * markdown, media, image fallback) works for files the user uploaded
 * into Drive.
 *
 * Metadata (filename, mime, size) comes straight off the row — Drive
 * already has it, so there's no separate metadata request like the
 * workspace path takes. For markdown / code renderers we still need to
 * pre-fetch the text body since the markdown / shiki renderers don't take
 * a URL; the binary renderers (PDF, DOCX, sheet, image, video, audio)
 * fetch their own bytes from `inlineUrl` and don't need the pre-fetch.
 *
 * Server cap on the text preview path is 2 MB (see
 * `/api/drive/objects/[id]/preview`). The client cap below is a defensive
 * second guard; we mark the result as `truncated` when it trips so the
 * markdown renderer's truncation banner shows.
 */
const TEXT_PREVIEW_BYTE_CAP = 1 * 1024 * 1024;

export function DriveFileViewer({
  row,
  theme,
}: {
  row: DriveObjectRow;
  theme?: "light" | "dark";
}): React.ReactElement {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const apiFetch = useWorkspaceApi();
  // The embed authenticates with a per-request bearer, not a cookie — see the
  // blob bridge below.
  const inEmbed = Boolean(useWorkspaceFetchContext()?.getAuthHeaders);

  // Unscoped for `apiFetch` (which adds the `/api/w/<slug>` prefix itself);
  // the pre-scoped form is what the renderers load bytes from directly.
  const previewPath = `/api/drive/objects/${encodeURIComponent(row.id)}/preview`;
  const inlineUrl = React.useMemo(
    () => workspaceApiPath(workspaceSlug, previewPath),
    [previewPath, workspaceSlug],
  );

  const rendererKind = pickRenderer({
    name: row.filename,
    path: row.filename,
    contentType: row.mime_type,
  });
  const needsText = rendererKind === "markdown" || rendererKind === "code";

  const [content, setContent] = React.useState<string | null>(null);
  const [textError, setTextError] = React.useState<string | null>(null);
  const [truncated, setTruncated] = React.useState(false);
  // Start in the loading state when text is needed so we don't briefly
  // render the empty-string content before the effect fires.
  const [textLoading, setTextLoading] = React.useState(needsText);

  React.useEffect(() => {
    if (!needsText) {
      setContent(null);
      setTextError(null);
      setTruncated(false);
      setTextLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setContent(null);
    setTextError(null);
    setTruncated(false);
    setTextLoading(true);
    (async () => {
      try {
        const res = await apiFetch(previewPath, {
          cache: "no-store",
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error(await readPreviewError(res));
        const buf = await res.arrayBuffer();
        if (ctrl.signal.aborted) return;
        const isTruncated = buf.byteLength > TEXT_PREVIEW_BYTE_CAP;
        const slice = isTruncated
          ? buf.slice(0, TEXT_PREVIEW_BYTE_CAP)
          : buf;
        const decoder = new TextDecoder("utf-8", { fatal: false });
        const text = decoder.decode(slice);
        setContent(text);
        setTruncated(isTruncated);
      } catch (err) {
        if ((err as { name?: string } | null)?.name === "AbortError") return;
        setTextError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!ctrl.signal.aborted) setTextLoading(false);
      }
    })();
    return () => ctrl.abort();
  }, [apiFetch, needsText, previewPath]);

  // Binary renderers load their bytes through an `<img>` / `<iframe>` src or a
  // plain same-origin fetch, none of which can carry the embed's bearer — so
  // in that lane fetch the bytes once with it and hand the renderer a
  // same-document `blob:` URL instead. No-op in the app, where the session
  // cookie authenticates browser-issued byte requests directly.
  const [blobBytes, setBlobBytes] = React.useState<{
    url: string;
    error: string | null;
  } | null>(null);
  React.useEffect(() => {
    if (!inEmbed || needsText) {
      setBlobBytes(null);
      return;
    }
    let objectUrl: string | null = null;
    let cancelled = false;
    setBlobBytes(null);
    void (async () => {
      try {
        const res = await apiFetch(previewPath, { cache: "no-store" });
        if (!res.ok) throw new Error(await readPreviewError(res));
        const bytes = await res.blob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(bytes);
        setBlobBytes({ url: objectUrl, error: null });
      } catch (err) {
        if (!cancelled) {
          setBlobBytes({
            url: "",
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [apiFetch, inEmbed, needsText, previewPath]);

  if (needsText && textLoading) {
    return <FileViewerLoading />;
  }

  if (needsText && textError) {
    return (
      <FileViewerErrorPanel
        name={row.filename}
        size={row.size_bytes}
        contentType={row.mime_type}
        downloadUrl={inlineUrl}
        reason={t("Preview failed: {message}", { message: textError })}
      />
    );
  }

  // Embed: hold the render until the authed bytes are ready (or surface their
  // error) so a byte renderer never briefly hits — and 401s on — the raw URL.
  if (inEmbed && !needsText) {
    if (blobBytes?.error) {
      return (
        <FileViewerErrorPanel
          name={row.filename}
          size={row.size_bytes}
          contentType={row.mime_type}
          downloadUrl={inlineUrl}
          reason={t("Preview failed: {message}", { message: blobBytes.error })}
        />
      );
    }
    if (!blobBytes) return <FileViewerLoading />;
  }

  const bytesUrl = blobBytes?.url ?? inlineUrl;

  return (
    <FileViewerCore
      name={row.filename}
      path={row.filename}
      contentType={row.mime_type}
      content={content}
      truncated={truncated}
      binary={!needsText}
      size={row.size_bytes ?? null}
      inlineUrl={bytesUrl}
      downloadUrl={bytesUrl}
      theme={theme}
    />
  );
}

async function readPreviewError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    if (typeof body.error === "string" && body.error.length > 0) return body.error;
  } catch {
    /* fall through */
  }
  return `HTTP ${res.status}`;
}
