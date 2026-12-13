"use client";

import * as React from "react";

import {
  useWorkspaceApi,
  useWorkspaceSlug,
  workspaceApiPath,
} from "@/lib/api/workspace-fetch";
import { useWorkspaceFetchContext } from "@/lib/api/workspace-fetch-context";
import { useT } from "@/lib/i18n";
import { WorkspaceFetchError } from "@/lib/query/use-workspace-query";
import { useWorkspaceFileMetadata, workspaceFilePath } from "./use-workspace-file-metadata";

import { pickRenderer } from "./dispatch";
import { FileViewerCore, FileViewerErrorPanel, FileViewerLoading } from "./file-viewer-core";
import { rendererLoadsBySrc, rendererLoadsBytes, withRelayKey } from "./relay";

export type WorkspaceFileViewerProps = {
  agentSlug: string;
  /** Server path under the agent root, e.g. `users/me/workspace/thread/foo.pdf`. */
  path: string;
  /** Display name shown in the chrome — usually the leaf filename. */
  name: string;
  /** Optional display path for breadcrumb subtitles. */
  displayPath?: string;
  /**
   * Optional preferred theme override. Defaults to whatever the OS / app
   * theme exposes — Shiki swaps between `github-light` and `github-dark`
   * based on this.
   */
  theme?: "light" | "dark";
};

export function WorkspaceFileViewer({
  agentSlug,
  path,
  name,
  theme,
}: WorkspaceFileViewerProps): React.ReactElement {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const t = useT();

  const metaPath = workspaceFilePath(agentSlug, path);
  // We need the *workspace-scoped* URL for the renderer to fetch bytes
  // — `useWorkspaceApi` is hook-only, so for static URLs we route
  // through `workspaceApiPath` here. Renderers can't depend on the
  // workspace slug context.
  const inlineUrl = workspaceApiPath(workspaceSlug, `${metaPath}&mode=inline`);
  const downloadUrl = workspaceApiPath(workspaceSlug, `${metaPath}&mode=download`);
  // Slide decks and legacy office formats are converted to PDF by LibreOffice
  // on the runtime; the browser's native viewer draws the result.
  const renderPdfUrl = workspaceApiPath(workspaceSlug, `${metaPath}&mode=render-pdf`);
  // Files the renderer consumes as bytes ask the metadata call to relay them
  // to R2 in the same exec round trip (see relay.ts): the response then
  // carries a presigned URL the renderer loads straight away, so opening a
  // PDF costs one trip to the agent computer instead of two. Text formats
  // keep the plain call — its body IS their content.
  const wantsRelay = rendererLoadsBytes(pickRenderer({ name, path }));
  const { data: meta, error } = useWorkspaceFileMetadata(agentSlug, path, { relay: wantsRelay });

  // The embed authenticates via a per-request bearer, not a cookie — so the
  // byte-mode loads the renderers do (an <img>/<iframe>/<audio> `src`, or a
  // same-origin `fetch` in the sheet/docx renderers) would 401: none of those
  // can carry the `Authorization` header. When we're in that context, fetch the
  // bytes ONCE with the bearer and hand every renderer a same-document `blob:`
  // URL instead. Undefined in the app, where the session cookie authenticates
  // browser-loaded byte requests directly.
  const inEmbed = Boolean(useWorkspaceFetchContext()?.getAuthHeaders);
  // For a converted format the raw bytes are useless to the renderer — it wants
  // the PDF. Pre-fetch that instead, so the embed gets the same preview the app
  // does rather than falling back to a download card.
  const rendererKind = pickRenderer({ name, path, contentType: meta?.contentType });
  const needsPdfRender = rendererKind === "office-pdf";
  const bytesMode = needsPdfRender ? "render-pdf" : "inline";
  // What the metadata call relayed, if anything. The object is either the
  // file itself or, for a convertible office format, its PDF render — each
  // URL below only reuses it when it holds the right thing:
  //  - src renderers point straight at the presigned URL;
  //  - fetch renderers keep the same-origin route and pass the key back, so
  //    the route serves the existing object after one HEAD (no exec);
  //  - a Download click after a preview reuses the object the same way (never
  //    for a converted format, whose object is the PDF, not the source);
  //  - the embed's blob fetch below passes the key back too.
  const relay = meta?.relay ?? null;
  const fileRelayKey = relay?.kind === "file" ? relay.key : null;
  const renderRelayKey = relay?.kind === "rendered-pdf" ? relay.key : null;
  const relayedInlineUrl =
    relay && fileRelayKey && rendererLoadsBySrc(rendererKind)
      ? relay.url
      : withRelayKey(inlineUrl, fileRelayKey);
  const relayedDownloadUrl = withRelayKey(downloadUrl, fileRelayKey);
  const relayedRenderPdfUrl = withRelayKey(renderPdfUrl, renderRelayKey);
  const embedBytesPath = withRelayKey(
    `${metaPath}&mode=${bytesMode}`,
    needsPdfRender ? renderRelayKey : fileRelayKey,
  );
  const [blobBytes, setBlobBytes] = React.useState<{ url: string; error: string | null } | null>(
    null,
  );
  React.useEffect(() => {
    if (!inEmbed || !meta) {
      setBlobBytes(null);
      return;
    }
    let objectUrl: string | null = null;
    let cancelled = false;
    setBlobBytes(null);
    void (async () => {
      try {
        const res = await apiFetch(embedBytesPath, { cache: "no-store" });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? `HTTP ${res.status}`);
        }
        const bytes = await res.blob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(bytes);
        setBlobBytes({ url: objectUrl, error: null });
      } catch (err) {
        if (!cancelled) {
          setBlobBytes({ url: "", error: err instanceof Error ? err.message : String(err) });
        }
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [inEmbed, meta, apiFetch, embedBytesPath]);

  if (error) {
    return (
      <FileViewerErrorPanel
        name={name}
        downloadUrl={downloadUrl}
        reason={
          error instanceof WorkspaceFetchError && error.status === 413
            ? t("This file is larger than the 100 MB preview limit. Download to view locally.")
            : t("Preview failed: {message}", { message: error.message })
        }
      />
    );
  }

  if (!meta) {
    return <FileViewerLoading />;
  }

  // Embed: hold the render until the authed bytes are ready (or surface their
  // error), so a byte renderer never briefly hits — and 401s on — the raw API
  // URL before the blob resolves.
  if (inEmbed) {
    if (blobBytes?.error) {
      return (
        <FileViewerErrorPanel
          name={name}
          downloadUrl={downloadUrl}
          reason={t("Preview failed: {message}", { message: blobBytes.error })}
        />
      );
    }
    if (!blobBytes) {
      return <FileViewerLoading />;
    }
  }

  // In the embed the renderers load the same-document blob URL (no cookie
  // needed); in the app they use the workspace-scoped API URL (cookie auth).
  // For a converted format `blobBytes` holds the PDF, not the source — so it
  // stands in for `renderPdfUrl` and must NOT be used as the raw inline/download
  // URL (the download has to hand back the real .pptx, not its render).
  const effectiveInlineUrl = needsPdfRender
    ? inlineUrl
    : (blobBytes?.url ?? relayedInlineUrl);
  const effectiveDownloadUrl = needsPdfRender
    ? downloadUrl
    : (blobBytes?.url ?? relayedDownloadUrl);
  const effectiveRenderPdfUrl = needsPdfRender
    ? (blobBytes?.url ?? relayedRenderPdfUrl)
    : renderPdfUrl;

  return (
    <FileViewerCore
      name={name}
      path={path}
      contentType={meta.contentType}
      content={meta.content ?? null}
      truncated={meta.truncated}
      binary={meta.binary}
      size={meta.size ?? null}
      inlineUrl={effectiveInlineUrl}
      downloadUrl={effectiveDownloadUrl}
      renderPdfUrl={effectiveRenderPdfUrl}
      theme={theme}
    />
  );
}
