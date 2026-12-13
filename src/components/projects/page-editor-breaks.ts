/**
 * Where the Page editor's paper sheets break — at the same places the PDF
 * (the paginated view, paginated-page.tsx) breaks, so arranging a page in the
 * editor arranges the export.
 *
 * The view hands the body to Paged.js, which lays each sheet out with the
 * browser's own fragmentation and then starts the next sheet fresh. Its rules,
 * as they show up on the page:
 *
 *  - Text breaks between lines, keeping at least two lines on each side
 *    (`orphans: 2; widows: 2`); a paragraph that can't, moves whole.
 *  - Images, image rows and code blocks never split (`break-inside: avoid`).
 *  - A heading doesn't end a sheet (`break-after: avoid`): it moves on with
 *    the block it introduces. Only the one right before it, though.
 *  - A block that moves keeps its top margin on the new sheet; the continued
 *    half of a split paragraph starts flush (`[data-split-from]`).
 *
 * The editor can't hand a contenteditable to Paged.js, so it reproduces those
 * decisions here and draws them with floats: one float per break, from the
 * point where content must leave the sheet to where it resumes on the next.
 * Text lines that meet a float wrap below it; blocks that can't overlap one
 * (images, code — they establish their own formatting context) move below it
 * whole. The block spacing itself is the PDF's (page-editor-canvas.css), so the
 * heights being measured are the heights that will print.
 *
 * {@link nextBreak} is the decision, on plain numbers, and is unit tested;
 * {@link layOutSheets} measures the live editor and places the floats.
 */

export type UnitKind = "text" | "heading" | "atomic";

/** A vertical span in page-flow pixels (0 = top of the first sheet's content). */
export type Span = { top: number; bottom: number };

/** What {@link nextBreak} needs to know about the blocks, read lazily. */
export type UnitProbe = {
  count: number;
  kind: (index: number) => UnitKind;
  /** Border box, plus the top margin the PDF keeps when the block moves. */
  box: (index: number) => Span & { marginTop: number };
  /** Line boxes of a text or heading block, in order. */
  lines: (index: number) => readonly Span[];
  /** Slides: a divider ends its slide. */
  endsSheet?: (index: number) => boolean;
};

export type SheetBreak = {
  /** Where the float starts: anything at or below it continues on the next sheet. */
  at: number;
  /** How far below the next sheet's content top the moved content starts. */
  offset: number;
  /** The first block (whole, or the continued part) on the next sheet. */
  next: number;
};

/** The editor and the PDF lay text out with the same engine and CSS, so they
 * agree to a layout unit (1/64px); a block that overflows the PDF's page by
 * a tenth of a pixel moves there, so it must move here too. */
const EPSILON = 0.05;
const ORPHANS = 2;
const WIDOWS = 2;

/**
 * The break that ends the sheet whose content runs from `pageTop` to
 * `pageEnd`, starting the search at block `from` (the first block on it).
 * Null when everything from there fits.
 */
export function nextBreak(probe: UnitProbe, from: number, pageTop: number, pageEnd: number): SheetBreak | null {
  const atTop = (index: number) => probe.box(index).top <= pageTop + EPSILON;
  // Breaking at a line's middle wraps that line below the float and leaves
  // the one above it — robust to the sub-pixel drift of measured line boxes.
  const lineBreak = (line: Span) => line.top + (line.bottom - line.top) / 2;
  const split = (index: number, keep: number): SheetBreak => ({
    at: lineBreak(probe.lines(index)[keep]),
    offset: 0,
    next: index,
  });

  for (let index = from; index < probe.count; index++) {
    const box = probe.box(index);
    if (box.bottom <= pageEnd + EPSILON) {
      if (probe.endsSheet?.(index) && index + 1 < probe.count) {
        return { at: box.bottom + EPSILON, offset: 0, next: index + 1 };
      }
      continue;
    }

    const kind = probe.kind(index);
    if (kind === "text") {
      const lines = probe.lines(index);
      if (lines.length > 1) {
        // Lines already on earlier sheets (a paragraph continued onto this one).
        const before = lines.findIndex((line) => line.top >= pageTop - EPSILON);
        const firstHere = before < 0 ? lines.length : before;
        let fit = firstHere;
        while (fit < lines.length && lines[fit].bottom <= pageEnd + EPSILON) fit++;
        // Sub-pixel disagreement between the box and its lines: it fits.
        if (fit === lines.length) continue;
        const keep = Math.min(fit, lines.length - WIDOWS);
        if (keep - firstHere >= ORPHANS) return split(index, keep);
        // Nowhere to move it (it began on an earlier sheet, or opens this
        // one): break where it runs out of room, rules or not.
        if (firstHere > 0 || atTop(index)) return split(index, Math.min(Math.max(fit, firstHere + 1), lines.length - 1));
      }
    }

    // The block moves whole, and takes the heading right before it along —
    // one heading, as Paged.js does (an h2 above that h3 stays behind). A
    // heading already opening the sheet stays: moving it gains nothing.
    let first = index;
    if (first > from && probe.kind(first - 1) === "heading" && !atTop(first - 1)) first--;
    if (atTop(first)) {
      // Taller than a sheet and already at the top of one: let it run over,
      // and start the next sheet after it.
      if (index + 1 >= probe.count) return null;
      return { at: box.bottom + EPSILON, offset: probe.box(index + 1).marginTop, next: index + 1 };
    }
    const moving = probe.kind(first) === "atomic" ? null : probe.lines(first)[0];
    return {
      at: moving ? lineBreak(moving) : probe.box(first).top + 1,
      offset: probe.box(first).marginTop,
      next: first,
    };
  }
  return null;
}

// ---- The live editor ---------------------------------------------------------

const TEXT_TYPES = new Set(["paragraph", "bulletListItem", "numberedListItem", "quote"]);

type Unit = { element: HTMLElement; kind: UnitKind };

/** The blocks of a paper editor, in reading order: title, properties, body. */
function collectUnits(content: HTMLElement): Unit[] {
  const units: Unit[] = [];
  const title = content.querySelector<HTMLElement>("[data-page-title]");
  // The PDF's title is an h1, which never ends a sheet either.
  if (title) units.push({ element: title, kind: "heading" });
  const properties = content.querySelector<HTMLElement>(".page-editor-properties");
  if (properties) units.push({ element: properties, kind: "atomic" });
  content.querySelectorAll<HTMLElement>(".bn-editor .bn-block-content").forEach((element) => {
    const type = element.dataset.contentType ?? "";
    units.push({
      element,
      kind: type === "heading" ? "heading" : TEXT_TYPES.has(type) ? "text" : "atomic",
    });
  });
  return units;
}

/**
 * A text block's line boxes. The text's fragments say how many lines there are
 * and where each sits; the boxes themselves are stacked from the block's top
 * at the line height, rounded to a layout unit as the browser does — exact,
 * where glyph extents drift with the fonts on the line. A line that jumped (a
 * float pushed it onto this sheet) restarts at the sheet's top.
 */
function measureLines(element: HTMLElement, toFlow: (y: number) => number, box: Span, sheetTop: number): Span[] {
  const lineHeight = Math.round(parseFloat(getComputedStyle(element).lineHeight) * 64) / 64;
  const inline = element.querySelector(".bn-inline-content") ?? element;
  const range = document.createRange();
  range.selectNodeContents(inline);
  const glyphs = Array.from(range.getClientRects())
    .filter((rect) => rect.height > 0)
    .sort((a, b) => a.top - b.top);
  const rows: { top: number; bottom: number }[] = [];
  for (const rect of glyphs) {
    const row = rows[rows.length - 1];
    if (row && rect.top < row.bottom - 1) {
      row.top = Math.min(row.top, rect.top);
      row.bottom = Math.max(row.bottom, rect.bottom);
    } else {
      rows.push({ top: rect.top, bottom: rect.bottom });
    }
  }
  if (!rows.length || !(lineHeight > 0)) return [box];
  const lines: Span[] = [];
  let top = box.top;
  for (const row of rows) {
    const centre = toFlow((row.top + row.bottom) / 2);
    if (centre - top > lineHeight) {
      const pushed = centre - lineHeight / 2;
      top = Math.abs(pushed - sheetTop) < lineHeight / 2 ? sheetTop : pushed;
    }
    lines.push({ top, bottom: top + lineHeight });
    top += lineHeight;
  }
  return lines;
}

/** The nearest scrolling ancestor — its position is held across a relayout. */
function scroller(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(node).overflowY)) return node;
  }
  return null;
}

/**
 * Lay the editor's content out on sheets: rebuild the break floats inside
 * `breaks` (which must precede `content` in `flow`) and return the sheet
 * count. `pitch` is one sheet plus the gap to the next; `usable` its content
 * height — both in the canvas's own, unzoomed pixels.
 */
export function layOutSheets({ flow, breaks, content, pitch, usable }: {
  flow: HTMLElement;
  breaks: HTMLElement;
  content: HTMLElement;
  pitch: number;
  usable: number;
}): number {
  const scrolling = scroller(flow);
  const scrollTop = scrolling?.scrollTop;
  breaks.replaceChildren();
  const units = collectUnits(content);
  const frame = flow.getBoundingClientRect();
  // The paper canvas is CSS-zoomed: rects come back in screen pixels. Against
  // the exact width — offsetWidth rounds, and that drifts ~0.6px a sheet.
  const width = parseFloat(getComputedStyle(flow).width);
  const scale = width > 0 ? frame.width / width : 1;
  const toFlow = (y: number) => (y - frame.top) / scale;

  let sheets = 1;
  let from = 0;
  let resume = 0;
  // Every float moves what follows it, so each sheet is measured afresh.
  while (sheets < 500) {
    const boxes = new Map<number, Span & { marginTop: number }>();
    const box = (index: number) => {
      let measured = boxes.get(index);
      if (!measured) {
        const { element } = units[index];
        const rect = element.getBoundingClientRect();
        measured = { top: toFlow(rect.top), bottom: toFlow(rect.bottom), marginTop: parseFloat(getComputedStyle(element).marginTop) || 0 };
        boxes.set(index, measured);
      }
      return measured;
    };
    const probe: UnitProbe = {
      count: units.length,
      kind: (index) => units[index].kind,
      box,
      lines: (index) => measureLines(units[index].element, toFlow, box(index), resume),
    };
    const sheet = sheets - 1;
    const found = nextBreak(probe, from, resume, sheet * pitch + usable);
    if (!found) break;
    const at = Math.max(found.at, resume);
    const next = (sheet + 1) * pitch + found.offset;
    const spacer = document.createElement("div");
    spacer.className = "page-editor-spacer";
    spacer.style.marginTop = `${at - resume}px`;
    const gap = document.createElement("div");
    gap.className = "page-editor-break";
    gap.style.height = `${next - at}px`;
    breaks.append(spacer, gap);
    resume = next;
    from = found.next;
    sheets++;
  }
  if (scrolling && scrollTop !== undefined && scrolling.scrollTop !== scrollTop) scrolling.scrollTop = scrollTop;
  return sheets;
}
