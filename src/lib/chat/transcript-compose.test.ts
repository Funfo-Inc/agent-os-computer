import assert from "node:assert/strict";
import { test } from "node:test";

import { composeHydratedTranscript, matchActiveRunAnchor } from "./transcript-compose";
import type { ChatMessage } from "@/components/shell/types";

function user(id: string, body = id): ChatMessage {
  return { id, author: "You", role: "human", time: "10:00", body };
}

function agent(id: string, body = id): ChatMessage {
  return { id, author: "A", role: "agent", time: "10:00", body, status: "complete" };
}

function live(id: string, body = id): ChatMessage {
  return {
    id,
    author: "A",
    role: "agent",
    time: "10:00",
    body,
    status: "streaming",
    runId: "run1",
  };
}

function ids(messages: ChatMessage[]): string[] {
  return messages.map((message) => message.id);
}

test("with no active run the committed transcript is left alone", () => {
  const out = composeHydratedTranscript({
    committed: [user("u1"), agent("a1")],
    liveRegion: [],
    localTail: [],
    activeTurnAnchorId: null,
    hasActiveRun: false,
  });
  assert.deepEqual(ids(out), ["u1", "a1"]);
});

test("the live turn renders last, and replaces its committed partial", () => {
  const out = composeHydratedTranscript({
    committed: [user("u1"), agent("a1p", "half an ans")],
    liveRegion: [live("r1", "half an answer, complete")],
    localTail: [],
    activeTurnAnchorId: "u1",
    hasActiveRun: true,
  });
  assert.deepEqual(ids(out), ["u1", "r1"]);
});

test("a follow-up sent mid-run stays ABOVE the still-streaming turn", () => {
  // The live turn is the newest thing happening, so it reads at the bottom —
  // even though the run it belongs to answers `u1`. Hoisting it above `u2`
  // makes the stream appear to run backwards.
  const out = composeHydratedTranscript({
    committed: [user("u1"), agent("a1p", "half an ans"), user("u2")],
    liveRegion: [live("r1", "half an answer, complete")],
    localTail: [],
    activeTurnAnchorId: "u1",
    hasActiveRun: true,
  });
  assert.deepEqual(ids(out), ["u1", "u2", "r1"]);
});

test("only the anchored turn's committed rows are dropped", () => {
  const out = composeHydratedTranscript({
    committed: [
      user("u1"),
      agent("a1", "first answer"),
      user("u2"),
      agent("a2p", "partial second"),
    ],
    liveRegion: [live("r1", "complete second")],
    localTail: [],
    activeTurnAnchorId: "u2",
    hasActiveRun: true,
  });
  assert.deepEqual(ids(out), ["u1", "a1", "u2", "r1"]);
});

test("REGRESSION: no anchor means drop nothing, never guess", () => {
  // The run row is inserted ~1s before Mastra commits its user message, so a
  // freshly-started run legitimately has no anchor. Falling back to the last
  // user message here would delete `a1` — a COMPLETED turn (the QR code the
  // user was mid-way through acting on) — and hoist the live turn above the
  // optimistic bubble. Observed live on 2026-08-20.
  const out = composeHydratedTranscript({
    committed: [user("u1"), agent("a1", "here is a QR code, reply 完了")],
    liveRegion: [live("r1", "checking your authorization")],
    localTail: [user("optimistic-u2", "完了")],
    activeTurnAnchorId: null,
    hasActiveRun: true,
  });
  assert.deepEqual(ids(out), ["u1", "a1", "optimistic-u2", "r1"]);
});

test("an anchor that is not on this page drops nothing", () => {
  const out = composeHydratedTranscript({
    committed: [user("u1"), agent("a1")],
    liveRegion: [live("r1")],
    localTail: [],
    activeTurnAnchorId: "on-an-older-page",
    hasActiveRun: true,
  });
  assert.deepEqual(ids(out), ["u1", "a1", "r1"]);
});

test("optimistic user bubbles sit between history and the live answer", () => {
  const out = composeHydratedTranscript({
    committed: [user("u1"), agent("a1p")],
    liveRegion: [live("r1")],
    localTail: [user("optimistic-u2")],
    activeTurnAnchorId: "u1",
    hasActiveRun: true,
  });
  assert.deepEqual(ids(out), ["u1", "optimistic-u2", "r1"]);
});

// --- run ↔ user-message correlation ----------------------------------------

const U1 = { id: "u1", created_at: "2026-08-20T13:42:11.477Z" };
const DONE = { id: "u2", created_at: "2026-08-20T13:43:31.221Z" };
const RUN1 = { id: "run1", created_at: "2026-08-20T13:42:11.171Z" };
const RUN2 = { id: "run2", created_at: "2026-08-20T13:43:30.560Z" };

test("each run correlates to the message it answers", () => {
  assert.equal(matchActiveRunAnchor([U1, DONE], [RUN1, RUN2], "run1"), "u1");
  assert.equal(matchActiveRunAnchor([U1, DONE], [RUN1, RUN2], "run2"), "u2");
});

test("REGRESSION: a run whose message is not committed yet gets no anchor", () => {
  // Real timings from the reported thread: run2's row exists 0.7s before
  // Mastra commits 「完了」. Matching run2 on its own would find u1 — 79s away
  // but well inside any sane tolerance — and report it as run2's anchor. The
  // one-to-one assignment lets run1 claim u1, leaving run2 correctly
  // unmatched until its own message lands.
  assert.equal(matchActiveRunAnchor([U1], [RUN1, RUN2], "run2"), null);
  // ...and run1 still resolves normally in that same window.
  assert.equal(matchActiveRunAnchor([U1], [RUN1, RUN2], "run1"), "u1");
});

test("a run beyond the tolerance is not correlated", () => {
  const far = { id: "runX", created_at: "2026-08-20T18:00:00.000Z" };
  assert.equal(matchActiveRunAnchor([U1], [far], "runX"), null);
});

test("an unknown run id yields no anchor", () => {
  assert.equal(matchActiveRunAnchor([U1, DONE], [RUN1, RUN2], "run-nope"), null);
  assert.equal(matchActiveRunAnchor([], [RUN1], "run1"), null);
});

// --- a message steered into the active turn ---------------------------------

test("a steered message is part of the active turn, not the start of the next", () => {
  // Memory holds a partial copy of the in-flight turn, the steered message
  // included; the fold draws the whole turn. Stopping at the steered row would
  // keep it and what followed, and show both twice.
  const steered: ChatMessage = { ...user("s1", "one more thing"), steerId: "s1" };
  const out = composeHydratedTranscript({
    committed: [user("u1"), agent("a1"), user("u2"), agent("a2-partial"), steered, agent("a2-more")],
    liveRegion: [live("live-a"), { ...live("live-steer"), role: "human", steerId: "s1" }, live("live-b")],
    localTail: [],
    activeTurnAnchorId: "u2",
    hasActiveRun: true,
  });
  assert.deepEqual(ids(out), ["u1", "a1", "u2", "live-a", "live-steer", "live-b"]);
});

test("a finished turn's steered message is left alone when a later turn is live", () => {
  const steered: ChatMessage = { ...user("s1", "one more thing"), steerId: "s1" };
  const out = composeHydratedTranscript({
    committed: [user("u1"), agent("a1"), steered, agent("a1-more"), user("u2"), agent("a2-partial")],
    liveRegion: [live("live-a")],
    localTail: [],
    activeTurnAnchorId: "u2",
    hasActiveRun: true,
  });
  assert.deepEqual(ids(out), ["u1", "a1", "s1", "a1-more", "u2", "live-a"]);
});
