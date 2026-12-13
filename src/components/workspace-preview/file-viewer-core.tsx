"use client";

import * as React from "react";

import { useT } from "@/lib/i18n";

import { pickRenderer, shikiLangForExtension, type RendererKind } from "./dispatch";

const PdfRenderer = React.lazy(() => import("./renderers/pdf"));
const OfficePdfRenderer = React.lazy(() => import("./renderers/office-pdf"));
const DocxRenderer = React.lazy(() => import("./renderers/docx"));
const SheetRenderer = React.lazy(() => import("./renderers/sheet"));
const MarkdownRenderer = React.lazy(() => import("./renderers/markdown"));
const HtmlRenderer = React.lazy(() => import("./renderers/html"));
const CodeRenderer = React.lazy(() => import("./renderers/code"));
const ImageRenderer = React.lazy(() => import("./renderers/image"));
const MediaRenderer = React.lazy(() => import("./renderers/media"));
const FallbackRenderer = React.lazy(() => import("./renderers/fallback"));
const MapRenderer = React.lazy(() => import("@/components/chat/visual-map").then((m) => ({ default: m.VisualMapFile })));

/**
 * Shared host class for any preview surface (workspace or drive). Kept as
 * a constant so the workspace and drive wrappers can stack their own
 * loading / error panels in the same shell without diverging on layout.
 */
export const PREVIEW_HOST_CLASS = "flex h-full min-h-0 w-full flex-col";

/**
 * Generic file preview surface. The format-specific renderers (PDF, DOCX,
 * sheets, markdown, code, image, media, fallback) live behind `React.lazy`
 * so the first paint doesn't pull in SheetJS / docx-preview / shiki — only
 * the renderer for the file the user actually opened. (PDF rendering is
 * handed off to the browser's native PDF viewer via an `<iframe>`, so
 * there's no JS bundle for it at all.)
 *
 * Source-agnostic by design: feed it pre-resolved metadata + URLs so the
 * same component can back both the agent workspace preview and the Drive
 * preview without each one re-implementing the dispatch + renderer wiring.
 *
 * For markdown / code renderers, pass the file text in `content` (so the
 * markdown / shiki renderers can do their thing on the client). For binary
 * formats (PDF, DOCX, sheets, images, media), pass URLs in `inlineUrl` /
 * `downloadUrl` — the renderers fetch the bytes themselves.
 */
export type FileViewerCoreProps = {
  name: string;
  /**
   * Used for extension detection when picking the renderer / shiki lang.
   * For workspace files this is the full server path; for Drive files the
   * filename is enough.
   */
  path: string;
  contentType?: string | null;
  /** Pre-fetched text body for markdown/code; null for binary formats. */
  content: string | null;
  truncated?: boolean;
  binary?: boolean;
  size?: number | null;
  inlineUrl: string;
  downloadUrl: string;
  /**
   * Endpoint serving this file converted to PDF, for formats the browser can't
   * render (slide decks, legacy `.doc`/`.odt`/`.rtf`). Only the agent-workspace
   * viewer has one — the runtime does the conversion — so Drive and chat
   * attachments omit it and those formats degrade to the download panel.
   */
  renderPdfUrl?: string;
  theme?: "light" | "dark";
  /** HTML in the strictest frame (a free share from a Mac: `STRICT_FRAME_SANDBOX`). */
  strictFrame?: boolean;
};

export function FileViewerCore(props: FileViewerCoreProps): React.ReactElement {
  const t = useT();

  const rendererKind = pickRenderer({
    name: props.name,
    path: props.path,
    contentType: props.contentType,
  });

  return (
    <div className={PREVIEW_HOST_CLASS}>
      <React.Suspense fallback={<LoadingPanel label={t("Loading viewer…")} />}>
        {/\.map\.json$/i.test(props.path ?? props.name) && props.content && !props.truncated ? <div className="overflow-auto"><MapRenderer content={props.content} /></div> : <RendererSurface
          kind={rendererKind}
          name={props.name}
          path={props.path}
          contentType={props.contentType ?? undefined}
          content={props.content}
          truncated={props.truncated}
          binary={props.binary}
          size={props.size}
          inlineUrl={props.inlineUrl}
          downloadUrl={props.downloadUrl}
          renderPdfUrl={props.renderPdfUrl}
          theme={props.theme}
          strictFrame={props.strictFrame}
          t={t}
        />}
      </React.Suspense>
    </div>
  );
}

function RendererSurface({
  kind,
  name,
  path,
  contentType,
  content,
  truncated,
  binary,
  size,
  inlineUrl,
  downloadUrl,
  renderPdfUrl,
  theme,
  strictFrame,
  t,
}: {
  kind: RendererKind;
  name: string;
  path: string;
  contentType?: string;
  content: string | null;
  truncated?: boolean;
  binary?: boolean;
  size?: number | null;
  inlineUrl: string;
  downloadUrl: string;
  renderPdfUrl?: string;
  theme?: "light" | "dark";
  strictFrame?: boolean;
  t: (key: string, values?: Record<string, string | number | null | undefined>) => string;
}): React.ReactElement {
  switch (kind) {
    case "pdf":
      return <PdfRenderer inlineUrl={inlineUrl} />;
    case "office-pdf":
      // Only the agent-workspace viewer can convert these (it has a runtime
      // with LibreOffice behind it). Everywhere else the honest answer is the
      // download panel, which is what these formats did before conversion
      // existed.
      if (!renderPdfUrl) {
        return (
          <FallbackRenderer
            name={name}
            size={size ?? undefined}
            contentType={contentType}
            downloadUrl={downloadUrl}
          />
        );
      }
      return (
        <OfficePdfRenderer
          renderPdfUrl={renderPdfUrl}
          name={name}
          size={size ?? undefined}
          contentType={contentType}
          downloadUrl={downloadUrl}
        />
      );
    case "docx":
      return <DocxRenderer inlineUrl={inlineUrl} />;
    case "sheet":
      return <SheetRenderer inlineUrl={inlineUrl} name={name} />;
    case "image":
      return <ImageRenderer inlineUrl={inlineUrl} name={name} />;
    case "video":
      return (
        <MediaRenderer
          inlineUrl={inlineUrl}
          kind="video"
          downloadUrl={downloadUrl}
        />
      );
    case "audio":
      return (
        <MediaRenderer
          inlineUrl={inlineUrl}
          kind="audio"
          downloadUrl={downloadUrl}
        />
      );
    case "markdown":
      if (binary || typeof content !== "string") {
        return (
          <FallbackRenderer
            name={name}
            size={size ?? undefined}
            contentType={contentType}
            downloadUrl={downloadUrl}
            reason={t("Markdown body unavailable for preview.")}
          />
        );
      }
      return <MarkdownRenderer text={content} truncated={truncated} />;
    case "html":
      // The rendered view only needs `inlineUrl`; `content` (when present)
      // backs the source tab. Large HTML past the JSON-preview cap arrives
      // with `content === null` and renders preview-only.
      return (
        <HtmlRenderer
          inlineUrl={inlineUrl}
          text={binary ? null : content}
          truncated={truncated}
          theme={theme}
          strictFrame={strictFrame}
        />
      );
    case "code":
      if (binary || typeof content !== "string") {
        return (
          <FallbackRenderer
            name={name}
            size={size ?? undefined}
            contentType={contentType}
            downloadUrl={downloadUrl}
            reason={t("File body unavailable for preview.")}
          />
        );
      }
      return (
        <CodeRenderer
          text={content}
          lang={shikiLangForExtension(name, path)}
          truncated={truncated}
          theme={theme}
        />
      );
    case "fallback":
    default:
      return (
        <FallbackRenderer
          name={name}
          size={size ?? undefined}
          contentType={contentType}
          downloadUrl={downloadUrl}
        />
      );
  }
}

export function LoadingPanel({ label }: { label: string }): React.ReactElement {
  return (
    <div className="flex h-full w-full items-center justify-center p-6 text-xs text-muted-foreground">
      {label}
    </div>
  );
}

/**
 * Wraps the lazy `FallbackRenderer` in the same host shell + Suspense
 * boundary that `FileViewerCore` uses, so the two source-aware wrappers
 * (workspace and drive) can surface metadata fetch / text fetch errors
 * without each rebuilding the shell.
 */
export function FileViewerErrorPanel({
  name,
  size,
  contentType,
  downloadUrl,
  reason,
}: {
  name: string;
  size?: number | null;
  contentType?: string | null;
  downloadUrl: string;
  reason: string;
}): React.ReactElement {
  const t = useT();
  return (
    <div className={PREVIEW_HOST_CLASS}>
      <React.Suspense fallback={<LoadingPanel label={t("Loading…")} />}>
        <FallbackRenderer
          name={name}
          size={size ?? undefined}
          contentType={contentType ?? undefined}
          downloadUrl={downloadUrl}
          reason={reason}
        />
      </React.Suspense>
    </div>
  );
}

/**
 * Loading state used while metadata or text content is in flight. Same
 * host shell as `FileViewerCore` so the two surfaces don't shift layout
 * when the renderer mounts.
 */
export function FileViewerLoading({ label }: { label?: string }): React.ReactElement {
  const t = useT();
  return (
    <div className={PREVIEW_HOST_CLASS}>
      <LoadingPanel label={label ?? t("Loading file…")} />
    </div>
  );
}
