"use client";

import * as React from "react";

export type SheetFrame = {
  id: string;
  revision: string;
  onSelection: (text: string) => void;
  onOverflow: (overflow: boolean) => void;
  onFind: (id: string) => void;
  onLink?: (target: string) => void;
};

export function useHtmlSheetBridge(
  frameRef: React.RefObject<HTMLIFrameElement | null>,
  frameLoaded: boolean,
  sheet: SheetFrame | undefined,
  findQuery: string,
) {
  const sheetId = sheet?.id;
  const pageQuery = sheet ? findQuery : "";
  React.useEffect(() => {
    if (!sheet || !frameLoaded) return;
    const receive = (event: MessageEvent) => {
      const data = event.data;
      if (!event.source || event.source !== frameRef.current?.contentWindow ||
        data?.type !== "agent-os:sheet" || data.id !== sheet.id) return;
      if (typeof data.link === "string" && data.link.length <= 400) sheet.onLink?.(data.link);
      if (typeof data.text === "string") sheet.onSelection(data.text.slice(0, 2000));
      if (typeof data.overflow === "boolean") sheet.onOverflow(data.overflow);
      if (pageQuery && data.query === pageQuery && typeof data.found === "string") sheet.onFind(data.found);
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [sheet, frameLoaded, pageQuery, frameRef]);
  React.useEffect(() => {
    if (sheetId && frameLoaded) frameRef.current?.contentWindow?.postMessage({ type: "agent-os:show-sheet", id: sheetId }, "*");
  }, [sheetId, frameLoaded, frameRef]);
  React.useEffect(() => {
    if (pageQuery && frameLoaded) frameRef.current?.contentWindow?.postMessage({ type: "agent-os:find-sheet", query: pageQuery }, "*");
  }, [pageQuery, frameLoaded, frameRef]);
}
