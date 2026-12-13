"use client";

import * as React from "react";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/button";
import { useWorkspaceApi, useWorkspaceSlug, workspaceApiPath } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { downloadHtmlBlob } from "./download-html-blob";
import { EMBED_HEIGHT_DEFAULT } from "./embed-height";
import type { BodySegment } from "./page-embeds";
import { blobDataUrl } from "./widget-export-assets";
import { prepareWidgetExport } from "./widget-export";
import { PAPER_SCHEME } from "./embed-theme-toggle";
import { projectAssetApiPath } from "./project-paths";

const DOCUMENT_CSS = `
  * { box-sizing: border-box; }
  body { margin: auto; max-width: 54rem; padding: clamp(1rem, 4vw, 3rem); color: #202124; background: white;
    font: 16px/1.6 system-ui, sans-serif; overflow-wrap: anywhere; }
  h1, h2, h3 { line-height: 1.25; }
  a { color: #315bae; }
  iframe { display: block; width: 100%; border: 0; }
  img, video, svg { max-width: 100%; height: auto; }
  .page-image { width: var(--page-image-width, auto); }
  .page-image-row { display: flex; gap: .5rem; align-items: flex-start; }
  .page-image-row img { flex: 0 1 auto; min-width: 0; }
  table { width: 100%; border-collapse: collapse; margin: 1rem 0; }
  th, td { border: 1px solid #d8dce0; padding: .4rem .6rem; text-align: start; vertical-align: top; }
  th, pre { background: #f5f6f7; }
  pre { padding: .75rem; overflow: auto; }
  blockquote { margin-inline: 0; border-inline-start: 3px solid #ccc; padding-inline-start: 1rem; }
  dt { font-weight: 600; } dd { margin: 0 0 .5rem; }
`;

/** Serialize only the document renderer's article. Discussions, editor controls
 * and the reader's session never enter the downloaded file. */
export async function makePageHtmlFile(article: HTMLElement, title: string, projectId: string, workspaceSlug: string,
  segments: BodySegment[], fetchApi: ReturnType<typeof useWorkspaceApi>, signal: AbortSignal) {
  const doc = document.implementation.createHTMLDocument(title);
  doc.documentElement.lang = document.documentElement.lang;
  const encoding = doc.createElement("meta");
  encoding.setAttribute("charset", "utf-8");
  doc.head.prepend(encoding);
  const viewport = doc.createElement("meta");
  viewport.name = "viewport";
  viewport.content = "width=device-width, initial-scale=1";
  const style = doc.createElement("style");
  style.textContent = DOCUMENT_CSS;
  doc.head.append(viewport, style);
  const content = doc.importNode(article, true);
  content.hidden = false;
  doc.body.append(content);

  for (const link of doc.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    const href = link.getAttribute("href");
    if (href && !href.startsWith("#") && URL.canParse(href, location.href)) link.href = new URL(href, location.href).href;
  }

  // Only copy images from this Project's asset route and the checked Drive
  // preview route. External images retain their address.
  const assets = workspaceApiPath(workspaceSlug, projectAssetApiPath(projectId, ""));
  const attachments = workspaceApiPath(workspaceSlug, "/api/chat/attachments/");
  const images = new Map<string, string>();
  for (const img of doc.querySelectorAll<HTMLImageElement>("img[src]")) {
    const src = img.getAttribute("src");
    if (!src || !URL.canParse(src, location.href)) continue;
    const url = new URL(src, location.href);
    const drivePath = url.pathname.startsWith(attachments) ? url.pathname.slice(attachments.length) : "";
    const isAttachment = /^[\da-f-]{36}\/preview$/i.test(drivePath);
    if (url.origin !== location.origin || !(url.pathname.startsWith(assets) || isAttachment)) {
      img.src = url.href;
      continue;
    }
    const path = isAttachment ? "/api/chat/attachments/" + drivePath : projectAssetApiPath(projectId, "") + url.pathname.slice(assets.length);
    let source = images.get(path);
    if (!source) {
      const response = await fetchApi(path, { signal });
      if (!response.ok || !response.headers.get("content-type")?.startsWith("image/")) throw new Error("Image unavailable");
      source = await blobDataUrl(await response.blob());
      images.set(path, source);
    }
    img.src = source;
  }

  for (const slot of doc.querySelectorAll<HTMLElement>("[data-export-widget]")) {
    const segment = segments[Number(slot.dataset.exportWidget)];
    if (segment?.kind !== "html") throw Error("Missing widget");
    const frame = doc.createElement("iframe");
    frame.title = segment.label || segment.path;
    frame.height = String(segment.height ?? EMBED_HEIGHT_DEFAULT);
    frame.setAttribute("sandbox", "allow-scripts");
    frame.referrerPolicy = "no-referrer";
    const widget = await prepareWidgetExport({ projectId, path: segment.path, title: frame.title,
      tables: segment.tables, theme: segment.theme ?? PAPER_SCHEME }, fetchApi, signal);
    frame.srcdoc = widget.embedded;
    slot.replaceWith(frame);
  }

  return new Blob(["<!doctype html>\n", doc.documentElement.outerHTML], { type: "text/html;charset=utf-8" });
}

export function PageHtmlDownload({ children, projectId, segments, title, onDone }: {
  children: React.ReactNode;
  projectId: string;
  segments: BodySegment[];
  title: string;
  onDone?: () => void;
}) {
  const article = React.useRef<HTMLElement>(null);
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const fetchApi = useWorkspaceApi();
  const finish = React.useEffectEvent(() => onDone?.());

  React.useEffect(() => {
    const source = article.current!;
    const controller = new AbortController();
    const prepare = async () => {
      try {
        const file = await makePageHtmlFile(source, title, projectId, workspaceSlug, segments, fetchApi, controller.signal);
        if (!controller.signal.aborted) downloadHtmlBlob(file, title + ".html");
      } catch {
        if (!controller.signal.aborted) toast.error(t("Could not download this file."));
      }
      if (!controller.signal.aborted) finish();
    };
    void prepare();
    return () => controller.abort();
  }, [title, projectId, workspaceSlug, segments, fetchApi, t]);

  return <>
    <article ref={article} hidden>{children}</article>
    <div role="status" className="flex items-center justify-center gap-3 px-4 pt-20 text-sm text-muted-foreground">
      {t("Preparing HTML…")}
      <Button size="xs" variant="ghost" onClick={onDone}>{t("Cancel export")}</Button>
    </div>
  </>;
}
