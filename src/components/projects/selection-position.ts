import type { SelectionPosition } from "@/lib/discussion/selection-quotes";
import type { PageFormat } from "./page-format";

/** Capture where the excerpt is displayed now, before focusing the composer
 * clears the selection. Client rectangles already account for paper scaling. */
export function readSelectionPosition(range: Range, root: HTMLElement, format: PageFormat): SelectionPosition | undefined {
  if (format !== "continuous") {
    const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0);
    const sheets = root.querySelectorAll(".paper-pages .pagedjs_page, .page-editor-sheet");
    const selected: number[] = [];
    sheets.forEach((sheet, index) => {
      const bounds = sheet.getBoundingClientRect();
      if (rects.some(rect => rect.top < bounds.bottom && rect.bottom > bounds.top && rect.left < bounds.right && rect.right > bounds.left)) {
        selected.push(index + 1);
      }
    });
    if (!selected.length) return;
    const start = selected[0];
    const end = selected[selected.length - 1];
    return { kind: "page", start, ...(end > start ? { end } : {}) };
  }

  const start = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
  const content = start?.closest("[data-page-body], .bn-editor");
  if (!content || !root.contains(content)) return;
  let heading: string | undefined;
  for (const candidate of content.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    if (candidate.contains(range.startContainer) || (candidate.compareDocumentPosition(range.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING)) {
      heading = candidate.textContent?.trim() || heading;
    }
  }
  return heading ? { kind: "section", heading } : undefined;
}
