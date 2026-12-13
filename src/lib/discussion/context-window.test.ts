import assert from "node:assert/strict";
import { test } from "node:test";

import {
  clipContextMessage,
  CONTEXT_MESSAGE_CHARS,
  CONTEXT_MESSAGE_LIMIT,
  fitContextWindow,
  KICKOFF_CHAR_BUDGET,
} from "@/lib/discussion/context-window";
import { MAX_DISCUSSION_MESSAGE_CHARS } from "@/lib/discussion/message-limits";

/**
 * The prior-message window an `@`-mention hands an agent is the ONLY way that
 * agent ever sees a peer's reply — its own memory thread holds its own turns
 * on the anchor and never another agent's. So the clip has two jobs: carry
 * enough of a considered reply to be usable, and never let a cut message read
 * as a complete one.
 */

test("a message within the limit is passed through untouched", () => {
  const text = "Short answer.";
  assert.equal(clipContextMessage(text), text);
});

test("a message exactly at the limit keeps every character and gains no marker", () => {
  const text = "x".repeat(CONTEXT_MESSAGE_CHARS);
  const clipped = clipContextMessage(text);
  assert.equal(clipped, text);
  assert.ok(!clipped.endsWith("…"));
});

test("an over-long message is cut and marked, so the agent can tell it holds a fragment", () => {
  const clipped = clipContextMessage("y".repeat(CONTEXT_MESSAGE_CHARS + 500));
  // The marker is the whole point; a silent cut is the bug this guards.
  assert.ok(clipped.endsWith("…"));
  assert.equal(clipped.slice(0, -1), "y".repeat(CONTEXT_MESSAGE_CHARS));
});

test("an empty message survives the clip", () => {
  assert.equal(clipContextMessage(""), "");
});

test("the window carries a full paragraph of a peer's reply, not a sentence", () => {
  // Regression guard on the limit itself: at the old 500 a considered agent
  // reply lost its second half, which is exactly the part a peer needs.
  const reply = "The migration is expand then contract. ".repeat(20);
  assert.ok(reply.length > 500, "fixture must exceed the old limit");
  assert.ok(reply.length <= CONTEXT_MESSAGE_CHARS, "fixture must fit the new one");
  assert.equal(clipContextMessage(reply), reply);
});

test("the window is deep enough for a back-and-forth between several agents", () => {
  // Three agents plus a human trading replies runs past 20 messages quickly,
  // and the surface that drops the opening question is the one that reads as
  // an agent answering the wrong thing.
  assert.ok(CONTEXT_MESSAGE_LIMIT >= 30);
});

test("the message just before a mention arrives whole, not cut to 1,000", () => {
  // "paste, then @PM summarize the above": the paste is the newest prior
  // message and is exactly the one the agent needs in full.
  const paste = "p".repeat(20_000);
  assert.deepEqual(fitContextWindow(["older", paste], KICKOFF_CHAR_BUDGET), ["older", paste]);
});

test("once a message no longer fits whole, it and everything older are clipped", () => {
  const recent = "r".repeat(8_000);
  const long = "l".repeat(5_000);
  const oldest = "o".repeat(300);
  const fitted = fitContextWindow([oldest, long, recent], 10_000);
  assert.deepEqual(fitted, [oldest, clipContextMessage(long), recent]);
});

test("an older message stays clipped even when it would fit whole after a clip", () => {
  // Newest-first is the rule: the budget left after a clip doesn't go back to
  // whole text for something older.
  const fitted = fitContextWindow(["o".repeat(1_500), "l".repeat(5_000), "r".repeat(3_000)], 6_000);
  assert.deepEqual(fitted, [clipContextMessage("o".repeat(1_500)), clipContextMessage("l".repeat(5_000)), "r".repeat(3_000)]);
});

test("the oldest messages are left out when even their clips don't fit", () => {
  const fitted = fitContextWindow(["a".repeat(2_000), "b".repeat(2_000), "c".repeat(500)], 1_600);
  assert.deepEqual(fitted, [clipContextMessage("b".repeat(2_000)), "c".repeat(500)]);
});

test("the fitted window never exceeds its budget", () => {
  const texts = Array.from({ length: CONTEXT_MESSAGE_LIMIT }, (_, index) => "m".repeat(700 * (index + 1)));
  for (const budget of [0, 999, 10_000, KICKOFF_CHAR_BUDGET]) {
    const used = fitContextWindow(texts, budget).reduce((sum, text) => sum + text.length, 0);
    assert.ok(used <= budget, `used ${used} of ${budget}`);
  }
});

test("a spent budget leaves no context, and a negative one counts as spent", () => {
  assert.deepEqual(fitContextWindow(["x"], 0), []);
  assert.deepEqual(fitContextWindow(["x"], -5), []);
});

test("the kickoff budget holds a full-size message with room left for context", () => {
  // The mentioning message always arrives whole, so the budget must exceed
  // the longest message a surface accepts.
  assert.ok(KICKOFF_CHAR_BUDGET - MAX_DISCUSSION_MESSAGE_CHARS >= 5 * CONTEXT_MESSAGE_CHARS);
});
