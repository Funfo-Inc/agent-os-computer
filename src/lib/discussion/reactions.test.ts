import assert from "node:assert/strict";
import { test } from "node:test";

import {
  isReactableEmoji,
  parseReactions,
  toggleReaction,
} from "@/lib/discussion/reactions";

test("parseReactions cleans malformed stored values", () => {
  assert.deepEqual(parseReactions(null), {});
  assert.deepEqual(parseReactions("👍"), {});
  assert.deepEqual(parseReactions(["👍"]), {});
  assert.deepEqual(
    parseReactions({ "👍": ["u1", "u1", 3, ""], "🎉": "not-a-list", "👀": [] }),
    { "👍": ["u1"] },
  );
});

test("toggleReaction adds, removes, and prunes", () => {
  const once = toggleReaction({}, "👍", "u1");
  assert.deepEqual(once, { "👍": ["u1"] });
  const two = toggleReaction(once, "👍", "u2");
  assert.deepEqual(two, { "👍": ["u1", "u2"] });
  const back = toggleReaction(two, "👍", "u1");
  assert.deepEqual(back, { "👍": ["u2"] });
  assert.deepEqual(toggleReaction(back, "👍", "u2"), {});
});

test("isReactableEmoji accepts emoji, rejects prose and junk", () => {
  assert.equal(isReactableEmoji("👍"), true);
  assert.equal(isReactableEmoji("👨‍👩‍👧‍👦"), true);
  assert.equal(isReactableEmoji(""), false);
  assert.equal(isReactableEmoji("hello world"), false);
  assert.equal(isReactableEmoji("👍 "), false);
  assert.equal(isReactableEmoji("lol"), false);
  assert.equal(isReactableEmoji("abcdefghij"), false);
});
