import assert from "node:assert/strict";
import test from "node:test";

import type { FocusStep } from "@/components/feed/use-focus-message";
import { nextFocusStep } from "@/components/feed/use-focus-message";

/**
 * The step a notification's deep link takes on each render, as the channel
 * loads underneath it.
 *
 * This decision shipped wrong: `useInfiniteQuery` reports `hasNextPage: false`
 * until a page actually lands, so the very first render — empty list, nothing
 * loaded — was indistinguishable from "looked everywhere, not there". It gave
 * up and cleared the URL before a single message had arrived, which is exactly
 * what a reader saw as "the notification just opens the channel".
 */
const step = (over: Partial<Parameters<typeof nextFocusStep>[0]> = {}): FocusStep =>
  nextFocusStep({
    found: false,
    loading: false,
    loadingOlder: false,
    hasOlder: false,
    pagesPulled: 0,
    ...over,
  });

test("the first render, before any page has landed, waits", () => {
  // The regression: `hasOlder` is false here NOT because history is exhausted
  // but because nothing is loaded yet.
  assert.equal(step({ loading: true, hasOlder: false }), "wait");
});

test("a page in flight is never evidence the message is absent", () => {
  assert.equal(step({ loadingOlder: true, hasOlder: true }), "wait");
  assert.equal(step({ loadingOlder: true, hasOlder: false }), "wait");
});

test("loaded and not found, with history left, pages back", () => {
  assert.equal(step({ hasOlder: true }), "page-back");
  assert.equal(step({ hasOlder: true, pagesPulled: 4 }), "page-back");
});

test("the paging budget is finite", () => {
  assert.equal(step({ hasOlder: true, pagesPulled: 5 }), "give-up");
  assert.equal(step({ hasOlder: true, pagesPulled: 50 }), "give-up");
});

test("loaded, not found, no history left — genuinely gone", () => {
  assert.equal(step({ hasOlder: false }), "give-up");
});

test("found wins over every in-flight state", () => {
  // A poll can land mid-search; having the message is the end of the story.
  assert.equal(step({ found: true, loading: true }), "reveal");
  assert.equal(step({ found: true, loadingOlder: true, hasOlder: true }), "reveal");
  assert.equal(step({ found: true, pagesPulled: 99 }), "reveal");
});
