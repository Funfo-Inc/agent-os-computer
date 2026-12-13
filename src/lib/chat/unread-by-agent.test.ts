import assert from "node:assert/strict";
import { test } from "node:test";

import { unreadThreadsByAgent } from "./unread";

const T1 = "2026-09-14T10:00:00.000Z";
const T2 = "2026-09-14T11:00:00.000Z";

test("an agent's count is the number of its threads that would carry the dot", () => {
  const counts = unreadThreadsByAgent(
    [
      { id: "a", agentSlug: "browser", lastReplyAt: T2, channelPlatform: null }, // never read
      { id: "b", agentSlug: "browser", lastReplyAt: T1, channelPlatform: null }, // read after
      { id: "c", agentSlug: "browser", lastReplyAt: T2, channelPlatform: null }, // read before
      { id: "d", agentSlug: "office", lastReplyAt: T2, channelPlatform: "slack" }, // channel: never
      { id: "e", agentSlug: "office", lastReplyAt: null, channelPlatform: null }, // no reply yet
      { id: "f", agentSlug: null, lastReplyAt: T2, channelPlatform: null }, // no agent
      { id: "g", agentSlug: "pm", lastReplyAt: T2, channelPlatform: null }, // running now
    ],
    new Map([
      ["b", T2],
      ["c", T1],
    ]),
    new Map([["g", "running"]]),
  );
  assert.deepEqual(counts, { browser: ["a", "c"] });
});

test("no unread threads means no keys at all, not zeros", () => {
  assert.deepEqual(
    unreadThreadsByAgent(
      [{ id: "a", agentSlug: "browser", lastReplyAt: T1, channelPlatform: null }],
      new Map([["a", T2]]),
      new Map(),
    ),
    {},
  );
});
