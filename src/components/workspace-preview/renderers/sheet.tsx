"use client";

import * as React from "react";

import { readWorkbook } from "../read-workbook";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * Parse XLSX / XLS / CSV / TSV in the browser via SheetJS Community and
 * render each sheet as an HTML table with a tab strip. CSV and TSV files
 * become single-sheet workbooks (named after the file) so the same UI
 * works without branching.
 *
 * Output goes through `XLSX.utils.sheet_to_html` because it preserves
 * merges, header rows, and basic formatting better than reading
 * `sheet_to_json` and rebuilding a table by hand. We strip `<style>` /
 * `<script>` defensively just in case a future SheetJS version starts
 * embedding sheet styles inline.
 */
type ParsedSheet = {
  name: string;
  html: string;
};

export function SheetRenderer({
  inlineUrl,
  name,
}: {
  inlineUrl: string;
  name: string;
}) {
  const t = useT();
  const [sheets, setSheets] = React.useState<ParsedSheet[] | null>(null);
  const [activeIndex, setActiveIndex] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    setSheets(null);
    setError(null);
    setActiveIndex(0);
    (async () => {
      try {
        const res = await fetch(inlineUrl, { credentials: "same-origin" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = await res.arrayBuffer();
        if (cancelled) return;
        const XLSX = (await import("xlsx")) as typeof import("xlsx");
        if (cancelled) return;
        const workbook = readWorkbook(XLSX, buf, name);
        const parsed: ParsedSheet[] = workbook.SheetNames.map((sheetName) => ({
          name: sheetName,
          html: sanitizeSheetHtml(
            XLSX.utils.sheet_to_html(workbook.Sheets[sheetName]!, {
              editable: false,
            }),
          ),
        }));
        if (!cancelled) setSheets(parsed);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [inlineUrl, name]);

  if (error) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-xs text-destructive">
        {error}
      </div>
    );
  }

  if (!sheets) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
        {t("Parsing spreadsheet…")}
      </div>
    );
  }

  if (sheets.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
        {t("Workbook contains no sheets.")}
      </div>
    );
  }

  const active = sheets[activeIndex] ?? sheets[0]!;

  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      {sheets.length > 1 ? (
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b bg-muted/40 px-2 py-1">
          {sheets.map((sheet, idx) => (
            <button
              key={`${sheet.name}-${idx}`}
              type="button"
              onClick={() => setActiveIndex(idx)}
              className={cn(
                "rounded px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors",
                idx === activeIndex
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:bg-background/60",
              )}
            >
              {sheet.name}
            </button>
          ))}
        </div>
      ) : null}
      <div className="flex-1 min-h-0 overflow-auto bg-background">
        {/* border-separate (not collapse) so borders travel with the sticky
            first row; cells draw bottom/right edges, the table draws the
            top/left outer edge once. */}
        <div
          className="sheet-host text-[11px] [&_table]:w-max [&_table]:min-w-full [&_table]:border-separate [&_table]:border-spacing-0 [&_table]:border-t [&_table]:border-l [&_table]:border-border [&_td]:border-b [&_td]:border-r [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_th]:border-b [&_th]:border-r [&_th]:border-border [&_th]:bg-muted/60 [&_th]:px-2 [&_th]:py-1 [&_tr:nth-child(even)_td]:bg-muted/30 [&_tr:first-child_td]:sticky [&_tr:first-child_td]:top-0 [&_tr:first-child_td]:z-10 [&_tr:first-child_td]:bg-muted [&_tr:first-child_th]:sticky [&_tr:first-child_th]:top-0 [&_tr:first-child_th]:z-10"
          dangerouslySetInnerHTML={{ __html: active.html }}
        />
      </div>
    </div>
  );
}

function sanitizeSheetHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/ on[a-z]+="[^"]*"/gi, "");
}

export default SheetRenderer;
