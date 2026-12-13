import assert from "node:assert/strict";
import { test } from "node:test";

import {
  COLLAPSED_MESSAGE_MAX_HEIGHT,
  createOverflowTracker,
  nextOverflowing,
} from "./user-message-overflow";

const MAX = COLLAPSED_MESSAGE_MAX_HEIGHT;

test("short messages never collapse", () => {
  assert.equal(nextOverflowing(false, 80), false);
  assert.equal(nextOverflowing(false, MAX), false);
});

test("messages well past the clamp collapse", () => {
  assert.equal(nextOverflowing(false, MAX + 25), true);
  assert.equal(nextOverflowing(true, MAX + 400), true);
});

test("a height inside the band keeps the previous decision", () => {
  assert.equal(nextOverflowing(false, MAX + 12), false);
  assert.equal(nextOverflowing(true, MAX + 12), true);
  assert.equal(nextOverflowing(true, MAX + 1), true);
});

test("an expanded-then-shrunk message stops collapsing at the clamp", () => {
  assert.equal(nextOverflowing(true, MAX), false);
});

test("a small reflow around the threshold cannot oscillate", () => {
  // Content measures just over the on-threshold, collapsing reflows it a few
  // pixels shorter, then back: the decision must settle after the first flip.
  let state = false;
  const flips: boolean[] = [];
  for (const height of [MAX + 26, MAX + 20, MAX + 26, MAX + 20, MAX + 26]) {
    const next = nextOverflowing(state, height);
    if (next !== state) flips.push(next);
    state = next;
  }
  assert.deepEqual(flips, [true]);
});

test("the tracker reports only real flips, never an unchanged decision", () => {
  // Re-measuring with the same answer must not reach React at all: a no-op
  // setState from a layout effect still queues a sync re-render, and enough
  // of those back to back trip "Maximum update depth exceeded".
  const reported: boolean[] = [];
  const track = createOverflowTracker((value) => reported.push(value));
  for (const height of [80, 80, MAX]) track(height);
  assert.deepEqual(reported, []);
  for (const height of [MAX + 400, MAX + 400, MAX + 12, MAX + 400]) track(height);
  assert.deepEqual(reported, [true]);
  for (const height of [MAX, 80, MAX + 12]) track(height);
  assert.deepEqual(reported, [true, false]);
});
