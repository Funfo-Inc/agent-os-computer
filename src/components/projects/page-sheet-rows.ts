/**
 * Row layout for the Pages grid, where every card takes its page's own shape —
 * a portrait sheet, a landscape sheet, a 16:9 deck — and a column grid can't
 * hold them: a wide card either leaves a hole where it wraps or, packed densely,
 * breaks the sort order. So the cards run in reading order through justified
 * rows instead: each row shares one height and fills the width, the way a photo
 * gallery lays out mixed orientations.
 *
 * The rules keep it looking like the sheet grid it replaced:
 * - Rows aim for the height plain sheets have at this width (`sheetHeight`).
 *   A row ends at the card that takes it below that height — with that card or
 *   without it, whichever lands nearer.
 * - Nothing narrows past `minWidth` as a plain sheet — the old column floor,
 *   which is what a card's text is laid out to fit.
 * - A row grows at most `MAX_GROWTH` to fill the line. One that would need more
 *   — two sheets before a deck that won't fit beside them — and the last row
 *   stay at sheet height and leave the rest of the line empty.
 *
 * With only plain sheets that is exactly the old `auto-fill` grid, row for row
 * and card for card, so a project without formats looks as it always did.
 */

export type SheetRow = {
  /** Indexes into the input, in order. */
  items: number[];
  /** Every card in the row is this tall; a card's width is `ratio × height`. */
  height: number;
};

export type SheetRowOptions = {
  /** The container's content width, px. */
  width: number;
  /** The narrowest a plain sheet may get, px. */
  minWidth: number;
  /** Space between cards in a row, px. */
  gap: number;
  /** A plain sheet's width ÷ height. */
  sheetRatio: number;
};

const EPSILON = 1e-6;
/** How far past sheet height a row may grow to fill its line. */
export const MAX_GROWTH = 1.25;

/** How tall a plain sheet is when sheets alone fill `width` in columns no
 * narrower than `minWidth` — the `repeat(auto-fill, minmax(…, 1fr))` result. */
export function sheetHeight({ width, minWidth, gap, sheetRatio }: SheetRowOptions): number {
  const columns = Math.max(1, Math.floor((width + gap) / (minWidth + gap) + EPSILON));
  return (width - gap * (columns - 1)) / columns / sheetRatio;
}

/** Split cards of the given aspect ratios (width ÷ height) into rows. */
export function sheetRows(ratios: readonly number[], options: SheetRowOptions): SheetRow[] {
  const { width, minWidth, gap, sheetRatio } = options;
  if (width <= 0 || ratios.length === 0) return [];
  const minHeight = minWidth / sheetRatio;
  const target = sheetHeight(options);
  // The height at which `count` cards whose ratios sum to `sum` fill the row.
  const fill = (sum: number, count: number) => (width - gap * (count - 1)) / sum;
  // How far a height strays from the target, the same either way.
  const miss = (height: number) => Math.abs(Math.log(height / target));

  const rows: SheetRow[] = [];
  let items: number[] = [];
  let sum = 0;
  const add = (index: number) => {
    items.push(index);
    sum += ratios[index]!;
  };
  const close = (last: boolean) => {
    const height = fill(sum, items.length);
    const filled = !last && height <= target * MAX_GROWTH + EPSILON;
    rows.push({ items, height: filled ? height : Math.min(height, target) });
    items = [];
    sum = 0;
  };
  ratios.forEach((ratio, index) => {
    if (items.length > 0) {
      const without = fill(sum, items.length);
      const withIt = fill(sum + ratio, items.length + 1);
      if (withIt < target - EPSILON) {
        if (withIt >= minHeight - EPSILON && miss(withIt) <= miss(without)) {
          add(index);
          close(false);
          return;
        }
        close(false);
      }
    }
    add(index);
  });
  if (items.length > 0) close(true);
  return rows;
}
