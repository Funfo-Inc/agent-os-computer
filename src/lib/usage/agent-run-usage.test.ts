import assert from "node:assert/strict";
import test from "node:test";
import { mergeAgentRunCounts, totalAgentRuns } from "./agent-run-usage";

test("trace and background counts join only by slug without double counting", () => {
  const counts = mergeAgentRunCounts([
    { slug: "agent-a", total: 5, errors: 1 },
    { slug: "agent-b", total: 2, errors: 0 },
    { slug: null, total: 99, errors: 99 },
  ], [
    { slug: "agent-b", total: 4, failed: 2 },
    { slug: "agent-a", total: 3, failed: 0 },
    { slug: "agent-c", total: 1, failed: 1 },
    { slug: null, total: 99, failed: 99 },
  ]);
  const none = { failedChats: 0, failedChatSessionId: null };
  assert.equal(counts.size, 3);
  assert.deepEqual(counts.get("agent-a"), { slug: "agent-a", total: 5, errors: 1, failedRuns: 0, ...none });
  assert.deepEqual(counts.get("agent-b"), { slug: "agent-b", total: 4, errors: 0, failedRuns: 2, ...none });
  assert.deepEqual(counts.get("agent-c"), { slug: "agent-c", total: 1, errors: 0, failedRuns: 1, ...none });
});

test("failed chat turns and the chat to open travel with the agent's counts", () => {
  const counts = mergeAgentRunCounts([
    { slug: "cody", total: 3, errors: 1 },
  ], [
    { slug: "cody", total: 4, failed: 0, failedChats: 1, failedChatSessionId: "chat-1" },
  ]);
  assert.deepEqual(counts.get("cody"), {
    slug: "cody", total: 4, errors: 1, failedRuns: 0, failedChats: 1, failedChatSessionId: "chat-1",
  });
});

test("the run total adds agents the way the rows do", () => {
  const traces = [
    { slug: "agent-a", total: 5, errors: 1 },
    { slug: "agent-b", total: 2, errors: 0 },
    { slug: null, total: 3, errors: 0 },
  ];
  const background = [
    { slug: "agent-b", total: 4, failed: 2 },
    { slug: "agent-c", total: 1, failed: 1 },
    { slug: null, total: 1, failed: 0 },
  ];
  // a: 5, b: max(2, 4) = 4, c: 1, unmatched: max(3, 1) = 3.
  assert.equal(totalAgentRuns(traces, background), 13);
  assert.equal(totalAgentRuns([], []), 0);
});
