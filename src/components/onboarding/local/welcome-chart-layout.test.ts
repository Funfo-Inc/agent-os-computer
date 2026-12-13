import assert from "node:assert/strict";
import test from "node:test";

import { WELCOME_CHART, layoutWelcomeChart, type Box } from "./welcome-chart-layout";

// The welcome's wide column is 768px with 24px each side, so the chart gets 720.
const WIDE = 720;

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function check(count: number, width: number) {
  const layout = layoutWelcomeChart(count, width);
  assert.equal(layout.tiles.length, count);
  for (const [index, box] of layout.tiles.entries()) {
    assert.ok(box.x >= 0 && box.x + box.w <= layout.width + 0.001, `tile ${index} is inside, ${count} at ${width}`);
    assert.ok(box.y + box.h <= layout.height, `tile ${index} is above the bottom`);
    assert.ok(!overlaps(box, layout.person), `tile ${index} clear of the person`);
    for (const other of layout.tiles.slice(index + 1)) assert.ok(!overlaps(box, other), `tiles apart, ${count} at ${width}`);
  }
  return layout;
}

test("the five agents a Mac with both coding tools starts with fit in one row", () => {
  const layout = check(5, WIDE);
  assert.equal(layout.rows, 1);
  assert.equal(layout.cols, 5);
  // Short enough that the list of agents to add starts well inside the window.
  assert.ok(layout.height <= 260, `height ${layout.height}`);
});

test("three agents make one centered row of roomy tiles", () => {
  const layout = check(3, WIDE);
  assert.equal(layout.rows, 1);
  assert.equal(layout.tiles[0]!.w, WELCOME_CHART.tile.max);
  const left = layout.tiles[0]!.x;
  const right = layout.width - (layout.tiles[2]!.x + layout.tiles[2]!.w);
  assert.ok(Math.abs(left - right) < 0.001);
});

test("a sixth agent starts a second row, centered under the first", () => {
  const layout = check(6, WIDE);
  assert.equal(layout.rows, 2);
  const last = layout.tiles[5]!;
  assert.ok(Math.abs(last.x + last.w / 2 - layout.width / 2) < 0.001);
  assert.equal(last.y, layout.tiles[0]!.y + WELCOME_CHART.tile.h + WELCOME_CHART.gap);
});

test("no line goes below the top of the first row, so none can cross a tile", () => {
  for (const count of [1, 2, 5, 6, 9, 14]) {
    for (const width of [320, 480, WIDE]) {
      const layout = check(count, width);
      const top = layout.tiles[0]!.y;
      for (const line of layout.lines) {
        assert.ok(line.y1 <= top && line.y2 <= top, `${count} agents at ${width}`);
        assert.ok(line.y1 >= layout.person.y + layout.person.h, "and none goes through the person");
      }
      // A stem, a drop per first-row tile, and a bar when there is more than one.
      assert.equal(layout.lines.length, 1 + layout.cols + (layout.cols > 1 ? 1 : 0));
    }
  }
});

test("a narrow window gets fewer columns and more rows", () => {
  const layout = check(5, 320);
  assert.equal(layout.cols, 2);
  assert.equal(layout.rows, 3);
});

test("nobody yet is only the person", () => {
  const layout = layoutWelcomeChart(0, WIDE);
  assert.deepEqual(layout.tiles, []);
  assert.deepEqual(layout.lines, []);
  assert.equal(layout.height, 2 * WELCOME_CHART.pad + WELCOME_CHART.person.h);
});
