"use client";

import * as React from "react";

import { useT } from "@/lib/i18n";
import { layOutSheets } from "./page-editor-breaks";
import { pageDimensions, type PageFormat } from "./page-format";
import "./page-editor-canvas.css";

const PX_PER_MM = 96 / 25.4;
const PAGE_GAP = 24;
/** Typing only re-lays the sheets once it pauses. */
const RELAYOUT_DELAY = 120;

/** Paper boundaries are layout only: the same live editor spans every sheet.
 * Floats reserve the bottom/top margins between sheets without inserting blocks
 * into the document, cloning editable DOM, or interrupting selection and undo.
 * Where they go is page-editor-breaks.ts: the PDF's own break rules, so a
 * sheet here ends where the exported page does. */
export function PageEditorCanvas({ format, header, children }: {
  format: PageFormat;
  /** Paper only: shown above the first sheet, outside the printable page. */
  header?: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useT();
  const viewport = React.useRef<HTMLDivElement>(null);
  const flow = React.useRef<HTMLDivElement>(null);
  const breaks = React.useRef<HTMLDivElement>(null);
  const content = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(800);
  const [pageCount, setPageCount] = React.useState(1);
  const dimensions = format === "continuous" ? null : pageDimensions(format);
  const paperWidth = (dimensions?.width ?? 0) * PX_PER_MM;
  const paperHeight = (dimensions?.height ?? 0) * PX_PER_MM;
  const margin = (dimensions?.margin ?? 0) * PX_PER_MM;
  const scale = dimensions ? Math.min(1, Math.max(0.1, width / paperWidth)) : 1;

  React.useEffect(() => {
    if (!dimensions || !viewport.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, [dimensions]);

  React.useEffect(() => {
    if (!dimensions || !content.current || !flow.current || !breaks.current) return;
    const element = content.current;
    const flowElement = flow.current;
    const breaksElement = breaks.current;
    let disposed = false;
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const layOut = () => {
      if (disposed) return;
      setPageCount(layOutSheets({
        flow: flowElement,
        breaks: breaksElement,
        content: element,
        pitch: paperHeight + PAGE_GAP,
        usable: paperHeight - 2 * margin,
      }));
    };
    const soon = () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(layOut);
    };
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(soon, RELAYOUT_DELAY);
    };
    const resize = new ResizeObserver(later);
    resize.observe(element);
    const mutations = new MutationObserver(later);
    mutations.observe(element, { childList: true, subtree: true, characterData: true });
    element.addEventListener("load", later, true);
    void document.fonts.ready.then(soon);
    soon();
    return () => {
      disposed = true;
      resize.disconnect();
      mutations.disconnect();
      element.removeEventListener("load", later, true);
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      breaksElement.replaceChildren();
    };
  }, [dimensions, format, margin, paperHeight, scale]);

  return (
    <div className={dimensions ? "page-editor-workspace px-6 pb-12 pt-20 max-md:px-3" : "px-8 pb-24 pt-20 max-md:px-4"} data-page-editor-format={format}>
      {dimensions && <div className="mb-4 text-center text-xs text-muted-foreground" aria-live="polite">
        {t(dimensions.label)} · {t("{count} pages", { count: pageCount })}
      </div>}
      <div ref={viewport}>
        {dimensions && header && <div className="mx-auto mb-4 rounded-lg border bg-background px-3 py-2" style={{ width: paperWidth * scale }}>{header}</div>}
        <div className={dimensions ? "page-editor-paper mx-auto" : "mx-auto w-full max-w-[44rem]"} style={dimensions ? {
          width: paperWidth,
          minHeight: pageCount * paperHeight + (pageCount - 1) * PAGE_GAP,
          padding: margin,
          zoom: scale,
          "--editor-usable-height": `${paperHeight - 2 * margin}px`,
        } as React.CSSProperties : undefined}>
          {dimensions && <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            {Array.from({ length: pageCount }, (_, index) => (
              <div key={index} className="page-editor-sheet absolute left-0 w-full" style={{ top: index * (paperHeight + PAGE_GAP), height: paperHeight }} />
            ))}
          </div>}
          <div ref={flow} className={dimensions ? "page-editor-flow" : undefined}>
            {/* Filled by layOutSheets, never by React. */}
            {dimensions && <div ref={breaks} aria-hidden="true" className="page-editor-breaks" contentEditable={false} />}
            <div ref={content} className={dimensions ? "page-editor-content" : "flex flex-col"}>
              {children}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
