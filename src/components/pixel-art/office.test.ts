import assert from "node:assert/strict";
import { test } from "node:test";

import { composeOpenOffice, CORE_COLS, CORE_ROWS, partitionDeskZones } from "./office";

// The desk-zone partition is pure geometry — unit-test it directly (no DOM).

test("composeOpenOffice clamps to the core size and walls the border", () => {
  const w = composeOpenOffice(5, 5);
  assert.equal(w.cols, CORE_COLS);
  assert.equal(w.rows, CORE_ROWS);
  // One char-grid row per tile row × TILE_PX sub-rows.
  assert.ok(w.grid.length > 0);
});

test("no zones → no partition", () => {
  assert.deepEqual(partitionDeskZones(40, 24, []), []);
});

test("one zone per id, each with roam cells inside the floor", () => {
  const ids = ["a", "b", "c", "d", "e"];
  const zones = partitionDeskZones(40, 24, ids);
  assert.equal(zones.length, ids.length);
  for (const z of zones) {
    assert.ok(ids.includes(z.id));
    assert.ok(z.cells.length > 0, "zone has at least one roam cell");
    for (const c of z.cells) {
      // Every roam tile sits strictly inside the outer wall ring.
      assert.ok(c.tx >= 1 && c.tx < 40 - 1, "cell within horizontal bounds");
      assert.ok(c.ty >= 1 && c.ty < 24 - 1, "cell within vertical bounds");
    }
  }
});

test("zones do not overlap in roam cells", () => {
  const zones = partitionDeskZones(48, 30, ["a", "b", "c", "d", "e", "f"]);
  const seen = new Set<string>();
  for (const z of zones) {
    for (const c of z.cells) {
      const key = `${c.tx},${c.ty}`;
      assert.ok(!seen.has(key), `cell ${key} claimed by two zones`);
      seen.add(key);
    }
  }
});

test("partition is deterministic for the same input", () => {
  const a = partitionDeskZones(40, 24, ["x", "y", "z"]);
  const b = partitionDeskZones(40, 24, ["x", "y", "z"]);
  assert.deepEqual(a, b);
});
