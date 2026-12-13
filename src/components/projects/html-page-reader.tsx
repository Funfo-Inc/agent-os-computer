"use client";

import * as React from "react";
import { ArrowLeftRight, ChevronDown, ChevronLeft, ChevronRight, Maximize, MessageSquareQuote, Minus, Pin, PinOff, Plus, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { sheetGeometry, type PageSheet, type SheetZoom } from "./html-sheet";
import type { SheetFrame } from "./use-html-sheet-bridge";

function Tool({ label, onClick, disabled, children }: {
  label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode;
}) {
  return <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" title={label}
    aria-label={label} disabled={disabled} onClick={onClick}>{children}</Button>;
}

/** The isolated content owns its controls. Page navigation, zoom and quoting
 * always belong to Agent OS, including when the sheet sits beside a chat. */
export function HtmlPageReader({ sheets, revision, pinned, onPin, onUnpin, onQuote, actions, renderFrame }: {
  sheets: PageSheet[];
  revision: string;
  pinned?: string;
  onPin?: (id: string) => void;
  onUnpin?: () => void;
  onQuote?: (text: string, id: string) => void;
  actions?: React.ReactNode;
  renderFrame: (sheet: SheetFrame) => React.ReactNode;
}) {
  const t = useT();
  const [selected, setSelected] = React.useState(sheets[0]?.id);
  const [zoom, setZoom] = React.useState<SheetZoom>(pinned ? "width" : "fit");
  const [pane, setPane] = React.useState({ width: 0, height: 0 });
  const [quote, setQuote] = React.useState("");
  const [overflow, setOverflow] = React.useState(false);
  const viewport = React.useRef<HTMLDivElement>(null);
  const index = sheets.findIndex(s => s.id === (pinned ?? selected));
  const current = sheets[index < 0 && !pinned ? 0 : index];
  const currentId = current?.id;
  const hasSheet = Boolean(current);
  React.useLayoutEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setPane({ width, height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasSheet]);
  React.useLayoutEffect(() => {
    viewport.current?.scrollTo(0, 0);
    setQuote("");
    setOverflow(false);
  }, [currentId, revision]);

  if (!current) return <div className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
    {t("This sheet is no longer available.")}
    {onUnpin && <Tool label={t("Unpin from chat")} onClick={onUnpin}><PinOff /></Tool>}
  </div>;

  const { width, height, scale } = sheetGeometry(current, pane, zoom);
  const position = Math.max(0, index);
  const move = (id: string) => {
    if (!pinned && sheets.some(item => item.id === id)) setSelected(id);
  };
  const step = (delta: number) => setZoom(Math.max(0.1, Math.min(3, Math.round((scale + delta) * 100) / 100)));
  const frame: SheetFrame = {
    id: current.id, revision, onOverflow: setOverflow, onSelection: setQuote, onFind: move,
  };
  const landscape = current.orientation === "landscape";
  return (
    <article className="@container/reader flex h-full min-h-0 min-w-0 flex-col bg-muted/40">
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b bg-background px-2 py-1.5 print:hidden">
        {pinned ? <span className="min-w-0 flex-1 truncate px-1 text-xs font-medium">{current.title}</span> : (
          <div className="flex min-w-0 items-center">
            <Tool label={t("Previous sheet")} disabled={position === 0} onClick={() => move(sheets[position - 1]!.id)}><ChevronLeft /></Tool>
            <DropdownMenu>
              <DropdownMenuTrigger aria-label={t("Sheet")}
                render={<Button type="button" variant="ghost" size="sm" />}
                className="h-8 max-w-36 min-w-0 gap-1 px-1.5 text-xs font-medium @2xl/reader:max-w-60">
                <span className="shrink-0 tabular-nums text-muted-foreground">{position + 1} / {sheets.length}</span>
                <span className="truncate">{current.title}</span>
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-h-80 min-w-56 max-w-[calc(100vw-2rem)] overflow-y-auto">
                <DropdownMenuRadioGroup value={current.id} onValueChange={value => move(String(value))}>
                  {sheets.map((sheet, i) => (
                    <DropdownMenuRadioItem key={sheet.id} value={sheet.id} closeOnClick className="wrap-anywhere">
                      <span className="shrink-0 tabular-nums text-muted-foreground">{i + 1}</span>
                      {sheet.title}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <Tool label={t("Next sheet")} disabled={position === sheets.length - 1} onClick={() => move(sheets[position + 1]!.id)}><ChevronRight /></Tool>
          </div>
        )}
        <div className="flex items-center">
          <Tool label={t("Zoom out")} disabled={scale <= 0.1} onClick={() => step(-0.1)}><Minus /></Tool>
          <button className="w-12 rounded py-1 text-xs tabular-nums hover:bg-muted" title={t("Actual size")} onClick={() => setZoom(1)}>{Math.round(scale * 100)}%</button>
          <Tool label={t("Zoom in")} disabled={scale >= 3} onClick={() => step(0.1)}><Plus /></Tool>
          <Tool label={t("Fit sheet")} onClick={() => setZoom("fit")}><Maximize /></Tool>
          <Tool label={t("Fit width")} onClick={() => setZoom("width")}><ArrowLeftRight /></Tool>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {onUnpin && <Tool label={t("Unpin from chat")} onClick={onUnpin}><PinOff /></Tool>}
          {onPin && <Tool label={t("Pin this sheet to chat")} onClick={() => onPin(current.id)}><Pin /></Tool>}
          {!pinned && <Tool label={t("Print this sheet or save as PDF")} onClick={() => window.print()}><Printer /></Tool>}
          {actions}
        </div>
      </div>
      <div className={cn("relative min-h-0 flex-1", pinned ? "m-2" : "m-4")}>
        <div className="absolute inset-0 flex overflow-auto overscroll-contain" ref={viewport}>
          <div className="m-auto shrink-0 overflow-hidden bg-white shadow-md ring-1 ring-black/5" data-sheet-paper={pinned ? undefined : ""}
            style={{ width: width * scale, height: height * scale }}>
            <div style={{ width, height, transform: "scale(" + scale + ")", transformOrigin: "top left" }}>
              {renderFrame(frame)}
            </div>
          </div>
        </div>
        {quote && onQuote && <Button className="absolute bottom-3 left-1/2 max-w-full -translate-x-1/2 shadow-lg print:hidden" size="sm"
          onMouseDown={event => event.preventDefault()} onClick={() => { onQuote(quote, current.id); setQuote(""); }}>
          <MessageSquareQuote />{t("Add selection to chat")}
        </Button>}
      </div>
      {overflow && <div role="status" className="border-t bg-background px-3 py-1.5 text-xs text-amber-700 dark:text-amber-400 print:hidden">
        {t("Content exceeds A4. Scroll inside the sheet to read it all.")}
      </div>}
      {!pinned && <style>{`@media print {
        @page { size: A4 ${landscape ? "landscape" : "portrait"}; margin: 0 }
        body *:has([data-sheet-paper]), body { margin:0!important;padding:0!important;display:block!important;position:static!important;overflow:visible!important;transform:none!important;border:0!important;height:auto!important;width:auto!important }
        body *:not(:has([data-sheet-paper])):not([data-sheet-paper],[data-sheet-paper] *) { display:none!important }
        [data-sheet-paper],[data-sheet-paper]>div { width:${landscape ? 297 : 210}mm!important;height:${landscape ? 210 : 297}mm!important;transform:none!important;box-shadow:none!important }
      }`}</style>}
    </article>
  );
}
