"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Loader2 } from "lucide-react";
import type { Previewer } from "pagedjs";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";
import { pageDimensions, type FixedPageFormat } from "./page-format";
import "./paginated-page.css";
import "./page-images.css";

const PX_PER_MM = 96 / 25.4;

function destroyPreview(preview: Previewer | undefined) {
  preview?.chunker.pages.forEach((page) => page.removeListeners());
  if (preview?.chunker.pagesArea) preview.chunker.destroy();
  if (preview?.polisher.styleEl) preview.polisher.destroy();
}

/** Print just the sheets, even when mounted inside a scrolling app shell. */
function preparePrint(root: HTMLElement, title: string, done: () => void) {
  const ancestors: HTMLElement[] = [];
  let parent = root.parentElement;
  while (parent && parent !== document.body) {
    parent.setAttribute("data-page-print-ancestor", "");
    ancestors.push(parent);
    parent = parent.parentElement;
  }
  const previousTitle = document.title;
  document.title = title;
  document.body.setAttribute("data-page-print", "");
  root.setAttribute("data-page-print-root", "");
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    document.title = previousTitle;
    document.body.removeAttribute("data-page-print");
    root.removeAttribute("data-page-print-root");
    ancestors.forEach((element) => element.removeAttribute("data-page-print-ancestor"));
    window.removeEventListener("afterprint", finish);
    done();
  };
  window.addEventListener("afterprint", finish);
  return finish;
}

export function PaginatedPage({ format, title, children, renderEmbed, exportRequested = false, onExportFinished, onRetryContent }: {
  format: FixedPageFormat;
  title: string;
  children: React.ReactNode;
  /** Live React embeds mount only in the final pages, never in the measuring source. */
  renderEmbed?: (id: string) => React.ReactNode;
  exportRequested?: boolean;
  onExportFinished?: () => void;
  onRetryContent?: () => void;
}) {
  const t = useT();
  const sourceRef = React.useRef<HTMLDivElement>(null);
  const hostRef = React.useRef<HTMLDivElement>(null);
  const viewportRef = React.useRef<HTMLDivElement>(null);
  const resizeFocusRef = React.useRef<string | null>(null);
  const visiblePreviewRef = React.useRef<Previewer | undefined>(undefined);
  const [width, setWidth] = React.useState(800);
  const [height, setHeight] = React.useState(0);
  const [count, setCount] = React.useState(0);
  const [status, setStatus] = React.useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = React.useState(0);
  const [slots, setSlots] = React.useState<HTMLElement[]>([]);
  const [exportError, setExportError] = React.useState(false);
  const dimensions = pageDimensions(format);
  const pageWidth = dimensions.width * PX_PER_MM;
  const scale = Math.min(1, Math.max(0.1, width / pageWidth));
  const doneRef = React.useRef(onExportFinished);
  doneRef.current = onExportFinished;

  React.useEffect(() => () => {
    destroyPreview(visiblePreviewRef.current);
    visiblePreviewRef.current = undefined;
  }, []);

  React.useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  React.useEffect(() => {
    const source = sourceRef.current;
    const host = hostRef.current;
    if (!source || !host) return;
    let disposed = false;
    let running = false;
    let queued = false;
    let timer: ReturnType<typeof setTimeout>;
    let preview: Previewer | undefined;
    const paginate = async () => {
      if (disposed) return;
      if (running) { queued = true; return; }
      if (source.querySelector('[data-paper-pending="true"]')) return;
      running = true;
      queued = false;
      setStatus("loading");
      // Reflow offscreen at 100%. Keep the current sheets and their scroll
      // extent intact until a complete replacement is ready; collapsing to a
      // loading placeholder clamps a long document's scroll position to zero.
      const staging = document.createElement("div");
      staging.className = "paper-pages paper-source";
      staging.style.width = `${dimensions.width * PX_PER_MM}px`;
      staging.setAttribute("aria-hidden", "true");
      staging.inert = true;
      source.after(staging);
      try {
        const { Previewer } = await import("pagedjs");
        await document.fonts.ready;
        await Promise.all(Array.from(source.querySelectorAll("img")).map((img) => img.decode().catch(() => undefined)));
        if (disposed) return;
        preview = new Previewer();
        const fragment = document.createDocumentFragment();
        Array.from(source.childNodes).forEach((node) => fragment.appendChild(node.cloneNode(true)));
        const css = `@page { size: ${dimensions.width}mm ${dimensions.height}mm; margin: ${dimensions.margin}mm; }
          .paper-document h1, .paper-document h2, .paper-document h3, .paper-document h4 { break-after: avoid; }
          .paper-document p, .paper-document li { orphans: 2; widows: 2; }
          .paper-document tr, .paper-document img, .paper-document [data-paper-embed] { break-inside: avoid; }
          .paper-document .page-image-row, .paper-document pre { break-inside: avoid; }`;
        const result = await preview.preview(fragment, [{ [window.location.href]: css }], staging);
        // Our source observer owns reflow. The library must not replace DOM
        // under React portals when a live app or the preview scale changes.
        result.pages.forEach((page) => page.removeListeners());
        if (disposed) return;
        if (queued) return;
        // Swap in one synchronous step. Read focus here, since the person can
        // keep interacting with the visible document while layout is running.
        const focused = document.activeElement;
        if (focused?.getAttribute("role") === "separator" && host.contains(focused)) {
          resizeFocusRef.current = focused.closest<HTMLElement>("[data-paper-embed]")?.dataset.paperEmbed ?? null;
        }
        const nextHeight = staging.offsetHeight;
        destroyPreview(visiblePreviewRef.current);
        host.replaceChildren(...Array.from(staging.childNodes));
        visiblePreviewRef.current = preview;
        preview = undefined;
        setCount(result.total);
        setHeight(nextHeight);
        setSlots(Array.from(host.querySelectorAll<HTMLElement>("[data-paper-embed]")));
        setStatus("ready");
      } catch (error) {
        if (!disposed) {
          console.error("Page pagination failed", error);
          setStatus("error");
        }
      } finally {
        destroyPreview(preview);
        preview = undefined;
        staging.remove();
        running = false;
        if (!disposed && queued) void paginate();
      }
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void paginate(), 100);
    };
    const observer = new MutationObserver(schedule);
    observer.observe(source, { childList: true, subtree: true, characterData: true, attributes: true });
    schedule();
    return () => {
      disposed = true;
      clearTimeout(timer);
      observer.disconnect();
      preview?.chunker.stop();
    };
  }, [dimensions, attempt]);

  React.useLayoutEffect(() => {
    const slot = slots.find((slot) => slot.dataset.paperEmbed === resizeFocusRef.current);
    if (!slot) return;
    slot.querySelector<HTMLElement>('[role="separator"]')?.focus({ preventScroll: true });
    resizeFocusRef.current = null;
  }, [slots]);

  // Native Print / Cmd-P should use the same sheets, including on public pages.
  React.useEffect(() => {
    if (status !== "ready" || !hostRef.current) return;
    const root = hostRef.current;
    let cleanup: (() => void) | undefined;
    const beforePrint = () => {
      if (!document.body.hasAttribute("data-page-print")) cleanup = preparePrint(root, title, () => {});
    };
    window.addEventListener("beforeprint", beforePrint);
    return () => { window.removeEventListener("beforeprint", beforePrint); cleanup?.(); };
  }, [status, title]);

  React.useEffect(() => {
    if (!exportRequested || status !== "ready" || !hostRef.current) return;
    const root = hostRef.current;
    let cleanup: (() => void) | undefined;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const started = Date.now();
    // Give mounted app portals a render, and wait for their actual frame load.
    const ready = () => {
      if (cancelled) return;
      if (root.querySelector('[data-paper-error="true"], [data-paper-pending="true"]')) {
        if (root.querySelector('[data-paper-error="true"]') || Date.now() - started > 30_000) setExportError(true);
        timer = setTimeout(ready, 100);
        return;
      }
      cleanup = preparePrint(root, title, () => doneRef.current?.());
      // Safari may return immediately; afterprint owns cleanup.
      try { window.print(); } catch { cleanup(); }
    };
    timer = setTimeout(ready, 250);
    return () => { cancelled = true; clearTimeout(timer); cleanup?.(); setExportError(false); };
  }, [exportRequested, status, title]);

  return (
    <div className="paper-workspace bg-muted/35 px-6 pb-12 pt-20 max-md:px-3"
      style={{ "--paper-content-height": `${dimensions.height - dimensions.margin * 2}mm` } as React.CSSProperties}>
      <div className="paper-source" ref={sourceRef} aria-hidden="true" inert style={{ width: `${dimensions.width - dimensions.margin * 2}mm` }}>
        <article className="paper-document">{children}</article>
      </div>
      {exportRequested && <div className="mb-4 flex items-center justify-center gap-3 text-xs text-muted-foreground" role="status">
        <span>{exportError ? t("Some content could not be loaded. Retry before exporting.") : t("Preparing PDF…")}</span>
        {exportError && onRetryContent && <Button variant="ghost" size="xs" onClick={onRetryContent}>{t("Retry")}</Button>}
        <Button variant="ghost" size="xs" onClick={onExportFinished}>{t("Cancel export")}</Button>
      </div>}
      <div className="mb-4 flex min-h-5 items-center justify-center gap-2 text-xs text-muted-foreground" role="status" aria-live="polite">
        {status === "loading" ? <><Loader2 className="size-3.5 animate-spin" />{t("Laying out pages…")}</> : status === "ready" ? <>{t(dimensions.label)}<span aria-hidden>·</span>{t("{count} pages", { count: String(count) })}</> : <>{t("Could not lay out this page.")}<Button size="xs" variant="ghost" onClick={() => setAttempt((n) => n + 1)}>{t("Retry")}</Button></>}
      </div>
      <div ref={viewportRef} className="w-full" style={{ overflowAnchor: "none" }}>
        <div className="relative mx-auto" style={{ width: pageWidth * scale, height: height > 0 ? height * scale : 320 }}>
          <div ref={hostRef} className="paper-pages origin-top-left" style={{ width: pageWidth, visibility: height > 0 ? "visible" : "hidden", transform: `scale(${scale})` }} />
        </div>
      </div>
      {renderEmbed && slots.map((slot, index) => createPortal(renderEmbed(slot.dataset.paperEmbed!), slot, `${slot.dataset.paperEmbed}-${index}`))}
    </div>
  );
}
