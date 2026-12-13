import assert from "node:assert/strict";
import { test } from "node:test";

import {
  moveCard,
  nearestSlot,
  orderByRank,
  ranksAfterReorder,
  ranksFromStored,
  ranksToStored,
} from "./lane-order";

const key = (card: string) => card;

test("cards without a saved place keep the order they came in", () => {
  assert.deepEqual(orderByRank(["a", "b", "c"], key, {}), ["a", "b", "c"]);
});

test("ranked cards come first by rank, and a new agent lands at the end", () => {
  const ranks = { c: 0, a: 1, b: 2 };
  assert.deepEqual(orderByRank(["a", "b", "c", "new"], key, ranks), ["c", "a", "b", "new"]);
  // Two unranked cards stay in the order they came in.
  assert.deepEqual(orderByRank(["x", "a", "y", "c"], key, ranks), ["c", "a", "x", "y"]);
});

test("moving a card shifts the cards between its old and new place", () => {
  assert.deepEqual(moveCard(["a", "b", "c", "d"], 3, 0), ["d", "a", "b", "c"]);
  assert.deepEqual(moveCard(["a", "b", "c", "d"], 0, 2), ["b", "c", "a", "d"]);
  assert.deepEqual(moveCard(["a", "b", "c"], 1, 1), ["a", "b", "c"]);
  // Out of range: nothing to move, and a far target is the last place.
  assert.deepEqual(moveCard(["a", "b"], 5, 0), ["a", "b"]);
  assert.deepEqual(moveCard(["a", "b", "c"], 0, 99), ["b", "c", "a"]);
});

test("the nearest place is found from the dragged card's center", () => {
  const slots = [
    { x: 0, y: 0, w: 100, h: 40 },
    { x: 150, y: 0, w: 100, h: 40 },
    { x: 0, y: 60, w: 100, h: 40 },
  ];
  assert.equal(nearestSlot(slots, { x: 40, y: 10 }), 0);
  assert.equal(nearestSlot(slots, { x: 190, y: 30 }), 1);
  assert.equal(nearestSlot(slots, { x: 60, y: 300 }), 2);
  assert.equal(nearestSlot([], { x: 0, y: 0 }), -1);
});

test("a reorder renumbers its lane, keeps other lanes, and drops cards that left", () => {
  const ranks = { "a:old": 4, "a:other-lane": 1, "a:x": 0, "a:y": 1 };
  const live = new Set(["a:other-lane", "a:x", "a:y", "a:z"]);
  assert.deepEqual(ranksAfterReorder(ranks, ["a:z", "a:x", "a:y"], live), {
    "a:other-lane": 1,
    "a:z": 0,
    "a:x": 1,
    "a:y": 2,
  });
});

test("ranks round-trip through the stored shape", () => {
  const ranks = { "a:cody": 0, "s:u1:ada": 3 };
  const stored = ranksToStored(ranks);
  assert.deepEqual(stored, { "rank:a:cody": { x: 0, y: 0 }, "rank:s:u1:ada": { x: 3, y: 0 } });
  assert.deepEqual(ranksFromStored(stored), ranks);
});

test("card positions saved before reordering are not read as ranks", () => {
  const stored = {
    // A free position from the earlier chart: bare card keys, any numbers.
    "a:cody": { x: -12.5, y: 54 },
    "m:u1": { x: 32, y: 10 },
    "rank:a:ada": { x: 2, y: 0 },
    // Not a whole, non-negative number: ignored.
    "rank:a:broken": { x: 1.5, y: 0 },
    "rank:a:negative": { x: -1, y: 0 },
    "rank:a:missing": null,
  };
  assert.deepEqual(ranksFromStored(stored), { "a:ada": 2 });
  assert.deepEqual(ranksFromStored(null), {});
  assert.deepEqual(ranksFromStored([1, 2]), {});
});
