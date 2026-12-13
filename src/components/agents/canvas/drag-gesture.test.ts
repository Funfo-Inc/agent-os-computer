import assert from "node:assert/strict";
import { test } from "node:test";

import { DRAG_SLOP_PX, dragStep } from "./drag-gesture";

// The card body both opens an agent's DM and drags the card. The threshold has
// to gate BOTH, which is the bug these cover: it used to gate only the
// "was this a drag?" flag while movement applied from the first pixel, so an
// ordinary click nudged the card and the layout save made the nudge stick.

const ORIGIN = { px: 100, py: 100, ox: 0, oy: 0 };

test("a click-sized wobble neither moves the card nor blocks the click", () => {
  for (const [dx, dy] of [
    [0, 0],
    [1, 0],
    [0, -2],
    [2, 2],
    [DRAG_SLOP_PX, 0],
  ]) {
    const step = dragStep(ORIGIN, { x: 100 + dx!, y: 100 + dy! }, 1, false);
    assert.equal(step.offset, null, `moved on a ${dx},${dy} wobble`);
    assert.equal(step.committed, false, `committed on a ${dx},${dy} wobble`);
  }
});

test("past the threshold it commits and applies the full delta", () => {
  const step = dragStep(ORIGIN, { x: 140, y: 130 }, 1, false);
  assert.equal(step.committed, true);
  // The full delta, not the distance past the threshold — the card catches up
  // to the cursor rather than trailing it by the slop forever.
  assert.deepEqual(step.offset, { x: 40, y: 30 });
});

test("a committed drag stays committed back inside the slop", () => {
  // Dragging a card back to where it started and releasing must rearrange, not
  // open a DM the user never asked for.
  const step = dragStep(ORIGIN, { x: 101, y: 100 }, 1, true);
  assert.equal(step.committed, true);
  assert.deepEqual(step.offset, { x: 1, y: 0 });
});

test("screen pixels are converted to canvas units by the zoom", () => {
  const zoomedIn = dragStep(ORIGIN, { x: 200, y: 100 }, 2, true);
  assert.deepEqual(zoomedIn.offset, { x: 50, y: 0 });
  const zoomedOut = dragStep(ORIGIN, { x: 200, y: 100 }, 0.5, true);
  assert.deepEqual(zoomedOut.offset, { x: 200, y: 0 });
});

test("a degenerate zoom cannot fling the card out of reach", () => {
  // Dividing by 0 would put the card at Infinity — off in canvas space with no
  // way back except the fit button.
  for (const scale of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const step = dragStep(ORIGIN, { x: 150, y: 100 }, scale, true);
    assert.ok(Number.isFinite(step.offset!.x), `scale ${scale} produced ${step.offset!.x}`);
    assert.ok(Number.isFinite(step.offset!.y), `scale ${scale} produced ${step.offset!.y}`);
  }
});

test("the drag continues from where the card already sat", () => {
  // Second drag of the same card: the delta adds to its existing offset rather
  // than snapping it back to the layout position.
  const moved = { px: 100, py: 100, ox: 25, oy: -10 };
  const step = dragStep(moved, { x: 150, y: 100 }, 1, true);
  assert.deepEqual(step.offset, { x: 75, y: -10 });
});
