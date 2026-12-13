import assert from "node:assert/strict";
import { test } from "node:test";

import { MAX_GROWTH, sheetHeight, sheetRows, type SheetRow } from "./page-sheet-rows";

const SHEET = 210 / 297;
const WIDE = 297 / 210;
const DECK = 16 / 9;
const FLOOR = 168 / SHEET;
const options = (width: number) => ({ width, minWidth: 168, gap: 16, sheetRatio: SHEET });
const close = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/** Each row's total width: its cards at the row's height plus the gaps. */
const rowWidth = (row: SheetRow, ratios: number[]) =>
  row.items.reduce((sum, index) => sum + ratios[index]! * row.height, 0) + 16 * (row.items.length - 1);

test("plain sheets lay out exactly like the auto-fill column grid", () => {
  for (const [width, columns] of [[358, 2], [728, 4], [1068, 5], [1440, 7]] as const) {
    const ratios = Array.from({ length: 12 }, () => SHEET);
    const rows = sheetRows(ratios, options(width));
    const column = (width - 16 * (columns - 1)) / columns;
    assert.deepEqual(
      rows.map((row) => row.items.length),
      Array.from({ length: Math.ceil(12 / columns) }, (_, i) => Math.min(columns, 12 - i * columns)),
      `${width}px`,
    );
    // Every row — the short last one too — holds the column width.
    for (const row of rows) assert.ok(close(row.height * SHEET, column), `${width}px: ${row.height}`);
  }
});

test("mixed shapes keep reading order", () => {
  const ratios = [SHEET, DECK, SHEET, SHEET, WIDE, SHEET, DECK, DECK, SHEET];
  for (const width of [358, 728, 1068, 1440]) {
    const rows = sheetRows(ratios, options(width));
    assert.deepEqual(rows.flatMap((row) => row.items), ratios.map((_, index) => index), `${width}px`);
  }
});

test("each row fills its line, or holds sheet height and leaves the rest empty", () => {
  const ratios = [DECK, SHEET, SHEET, WIDE, SHEET, DECK, SHEET, SHEET, SHEET, DECK, SHEET, WIDE, SHEET];
  for (const width of [358, 420, 728, 900, 1068, 1440]) {
    const target = sheetHeight(options(width));
    for (const row of sheetRows(ratios, options(width))) {
      const span = rowWidth(row, ratios);
      assert.ok(span <= width + 1e-6, `${width}px: row ${row.items} overflows`);
      assert.ok(
        close(span, width) || close(row.height, target),
        `${width}px: row ${row.items} neither fills (${span}) nor holds sheet height (${row.height})`,
      );
      assert.ok(row.height <= target * MAX_GROWTH + 1e-6, `${width}px: row ${row.items} grew too far`);
      // Only a card too wide for the pane on its own may go under the floor.
      if (row.items.length > 1) assert.ok(row.height >= FLOOR - 1e-6, `${width}px: under the floor`);
    }
  }
});

test("a row grows a little to fill its line rather than leave a gap", () => {
  // At 728px (four columns) a deck and a sheet fill the line 19% taller than
  // a sheet; a second sheet would squeeze them under the floor.
  const rows = sheetRows([DECK, SHEET, SHEET], options(728));
  assert.deepEqual(rows.map((row) => row.items), [[0, 1], [2]]);
  assert.ok(close(rowWidth(rows[0]!, [DECK, SHEET, SHEET]), 728));
  assert.ok(rows[0]!.height > sheetHeight(options(728)));
});

test("a row ends with the card that lands it nearer sheet height", () => {
  // At 1068px a landscape sheet and a sheet leave room, and a deck after them
  // lands the row just under sheet height — closer than stopping short.
  const ratios = [WIDE, SHEET, DECK, SHEET];
  const rows = sheetRows(ratios, options(1068));
  assert.deepEqual(rows[0]!.items, [0, 1, 2]);
  assert.ok(close(rowWidth(rows[0]!, ratios), 1068));
});

test("a row that would have to balloon to fill keeps sheet height instead", () => {
  // On a phone a deck won't fit beside a sheet, and a lone sheet stretched
  // across the line would be twice the size of every other.
  const rows = sheetRows([SHEET, DECK], options(358));
  assert.deepEqual(rows.map((row) => row.items), [[0], [1]]);
  assert.equal(rows[0]!.height, sheetHeight(options(358)));
  // The deck gets a row of its own, scaled down to the pane.
  assert.ok(close(DECK * rows[1]!.height, 358));
});

test("nothing to lay out until there is a width and a card", () => {
  assert.deepEqual(sheetRows([SHEET], options(0)), []);
  assert.deepEqual(sheetRows([], options(1068)), []);
});
