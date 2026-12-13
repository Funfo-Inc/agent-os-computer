import assert from "node:assert/strict";
import { test } from "node:test";

import { ALL_GLYPHS, PIXEL_GLYPH_SIZE, glyphForKind, glyphPath } from "./project-graph-glyphs";

test("every glyph is a square 12x12 pixel map", () => {
  for (const [name, grid] of Object.entries(ALL_GLYPHS)) {
    assert.equal(grid.length, PIXEL_GLYPH_SIZE, `${name} row count`);
    for (const [y, row] of grid.entries()) {
      assert.equal(row.length, PIXEL_GLYPH_SIZE, `${name} row ${y} width`);
      assert.match(row, /^[#.]+$/, `${name} row ${y} uses only # and .`);
    }
  }
});

test("glyphForKind maps each kind of thing", () => {
  assert.equal(glyphForKind("table"), ALL_GLYPHS.table);
  assert.equal(glyphForKind("row"), ALL_GLYPHS.row);
  assert.equal(glyphForKind("page"), ALL_GLYPHS.page);
  assert.equal(glyphForKind("folder"), ALL_GLYPHS.folder);
});

test("glyphPath merges each row's runs into one rectangle", () => {
  assert.equal(glyphPath(["##.#", "...."]), "M0 0h2v1h-2zM3 0h1v1h-1z");
});
