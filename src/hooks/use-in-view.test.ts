import assert from "node:assert/strict";
import { test } from "node:test";

import { inViewFromEntries } from "./use-in-view";

const entries = (...values: boolean[]) => values.map((isIntersecting) => ({ isIntersecting }));

test("a callback with several entries for one element is read from its end", () => {
  // A busy page gets the frames it missed in one callback, oldest first.
  assert.equal(inViewFromEntries(entries(false, true), false), true);
  assert.equal(inViewFromEntries(entries(true, false), false), false);
  assert.equal(inViewFromEntries(entries(true), false), true);
  assert.equal(inViewFromEntries(entries(false), false), false);
});

test("loading once starts if the element was on screen at any point", () => {
  assert.equal(inViewFromEntries(entries(false, true), true), true);
  // Scrolled past before the callback ran: it still loads.
  assert.equal(inViewFromEntries(entries(true, false), true), true);
  assert.equal(inViewFromEntries(entries(false, false), true), false);
});

test("a callback with no entries says nothing", () => {
  assert.equal(inViewFromEntries([], false), null);
  assert.equal(inViewFromEntries([], true), null);
});
