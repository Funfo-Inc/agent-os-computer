import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createReactionAck, settleAckAtTurnEnd } from "./channel-ack.js";
import { ReplyButtonsProcessor } from "./reply-buttons.js";

type Deferred = { promise: Promise<void>; resolve: () => void };

function deferred(): Deferred {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/**
 * Stand-in for the Lark adapter: records the outbound/reaction calls in order
 * (that ordering is the whole point of the module) and lets a test hold the
 * add or the post open to exercise the races.
 */
function fakeAdapter(options: { holdAdd?: Deferred; holdPost?: Deferred } = {}) {
  const calls: string[] = [];
  return {
    calls,
    async addReaction(_threadId: string, messageId: string, emoji: string) {
      if (options.holdAdd) await options.holdAdd.promise;
      calls.push(`add:${messageId}:${emoji}`);
    },
    async removeReaction(_threadId: string, messageId: string, emoji: string) {
      calls.push(`remove:${messageId}:${emoji}`);
    },
    async postMessage(threadId: string, message: unknown) {
      if (options.holdPost) await options.holdPost.promise;
      calls.push(`post:${threadId}:${String(message)}`);
      return { id: "om_reply" };
    },
    // Same encoding as the real adapter: lark:{chatId}:{rootId}.
    channelIdFromThreadId(threadId: string) {
      return threadId.split(":")[1] ?? threadId;
    },
  };
}

/** Let all pending microtask-chained fire-and-forget work settle. */
const flush = async () => {
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
};

describe("createReactionAck", () => {
  it("keeps the reaction on until the first outbound message has landed", async () => {
    const adapter = fakeAdapter();
    const ack = createReactionAck(adapter, { emoji: "OnIt", platform: "lark" });

    ack.begin("lark:oc_1:om_a", "om_a");
    await flush();
    // The handler has returned by now — the marker must survive it.
    assert.deepEqual(adapter.calls, ["add:om_a:OnIt"]);

    await adapter.postMessage("lark:oc_1:om_a", "hello");
    await flush();
    // Removal strictly AFTER the post, so there is never a moment with
    // neither the marker nor the reply on screen.
    assert.deepEqual(adapter.calls, [
      "add:om_a:OnIt",
      "post:lark:oc_1:om_a:hello",
      "remove:om_a:OnIt",
    ]);
  });

  it("waits for the reaction to be added before removing it", async () => {
    const holdAdd = deferred();
    const adapter = fakeAdapter({ holdAdd });
    const ack = createReactionAck(adapter, { emoji: "OnIt", platform: "lark" });

    ack.begin("lark:oc_1:om_a", "om_a");
    await adapter.postMessage("lark:oc_1:om_a", "fast reply");
    await flush();
    // Reply outran the reaction API call: removing now would leave the
    // reaction stuck on the message forever.
    assert.deepEqual(adapter.calls, ["post:lark:oc_1:om_a:fast reply"]);

    holdAdd.resolve();
    await flush();
    assert.deepEqual(adapter.calls, [
      "post:lark:oc_1:om_a:fast reply",
      "add:om_a:OnIt",
      "remove:om_a:OnIt",
    ]);
  });

  it("clears markers acked under a different thread id of the same chat", async () => {
    const adapter = fakeAdapter();
    const ack = createReactionAck(adapter, { emoji: "OnIt", platform: "lark" });

    // Two DM messages in one chat: each gets its own platform thread handle,
    // and the reply posts into the latest one.
    ack.begin("lark:oc_1:om_a", "om_a");
    ack.begin("lark:oc_1:om_b", "om_b");
    await adapter.postMessage("lark:oc_1:om_b", "answering both");
    await flush();

    assert.deepEqual(adapter.calls.slice(2), [
      "post:lark:oc_1:om_b:answering both",
      "remove:om_a:OnIt",
      "remove:om_b:OnIt",
    ]);
  });

  it("removes each marker once, however many messages the run posts", async () => {
    const adapter = fakeAdapter();
    const ack = createReactionAck(adapter, { emoji: "OnIt", platform: "lark" });

    ack.begin("lark:oc_1:om_a", "om_a");
    await adapter.postMessage("lark:oc_1:om_a", "part one");
    await flush();
    await adapter.postMessage("lark:oc_1:om_a", "part two");
    await flush();

    assert.equal(adapter.calls.filter((c) => c.startsWith("remove:")).length, 1);
  });

  it("settle() clears immediately for a run that will never post", async () => {
    const adapter = fakeAdapter();
    const ack = createReactionAck(adapter, { emoji: "OnIt", platform: "lark" });

    ack.begin("lark:oc_1:om_a", "om_a");
    ack.settle("lark:oc_1:om_a", "om_a");
    await flush();

    assert.deepEqual(adapter.calls, ["add:om_a:OnIt", "remove:om_a:OnIt"]);
  });

  it("clears a silent run on the safety timer", async () => {
    const adapter = fakeAdapter();
    const ack = createReactionAck(adapter, { emoji: "OnIt", platform: "lark", maxMs: 5 });

    ack.begin("lark:oc_1:om_a", "om_a");
    await new Promise((r) => setTimeout(r, 20));
    await flush();

    assert.deepEqual(adapter.calls, ["add:om_a:OnIt", "remove:om_a:OnIt"]);
  });

  it("does not remove reactions for conversations it never acked", async () => {
    const adapter = fakeAdapter();
    createReactionAck(adapter, { emoji: "OnIt", platform: "lark" });

    // e.g. an agent-initiated push into a chat nobody messaged.
    await adapter.postMessage("lark:oc_9:om_x", "scheduled report");
    await flush();

    assert.deepEqual(adapter.calls, ["post:lark:oc_9:om_x:scheduled report"]);
  });

  it("returns the adapter's own post result through the patched postMessage", async () => {
    const adapter = fakeAdapter();
    createReactionAck(adapter, { emoji: "OnIt", platform: "lark" });

    const result = await adapter.postMessage("lark:oc_1:om_a", "hi");
    assert.deepEqual(result, { id: "om_reply" });
  });
});

describe("settleAckAtTurnEnd", () => {
  it("clears the marker of a turn that ended without a reply", async () => {
    const adapter = fakeAdapter();
    const ack = createReactionAck(adapter, { emoji: "eyes", platform: "slack" });
    ack.begin("slack:C1:100.1", "200.1");
    await flush();
    settleAckAtTurnEnd(adapter, { threadId: "slack:C1:100.1", messageId: "200.1", isDM: false });
    await flush();
    assert.deepEqual(adapter.calls, ["add:200.1:eyes", "remove:200.1:eyes"]);
  });

  it("leaves another thread of the same channel alone, and takes a message that joined the turn", async () => {
    const adapter = fakeAdapter();
    const ack = createReactionAck(adapter, { emoji: "eyes", platform: "slack" });
    ack.begin("slack:C1:100.1", "200.1");
    ack.begin("slack:C1:100.1", "200.2"); // sent mid-run, same thread
    ack.begin("slack:C1:300.1", "300.1"); // another thread, still running
    await flush();
    settleAckAtTurnEnd(adapter, { threadId: "slack:C1:100.1", messageId: "200.1", isDM: false });
    await flush();
    assert.deepEqual(adapter.calls.slice(3).sort(), ["remove:200.1:eyes", "remove:200.2:eyes"]);
  });

  it("in a direct message clears the whole conversation", async () => {
    const adapter = fakeAdapter();
    const ack = createReactionAck(adapter, { emoji: "eyes", platform: "slack" });
    ack.begin("slack:D1:10.1", "10.1");
    ack.begin("slack:D1:10.2", "10.2");
    await flush();
    settleAckAtTurnEnd(adapter, { threadId: "slack:D1:", messageId: "10.1", isDM: true });
    await flush();
    assert.deepEqual(adapter.calls.slice(2).sort(), ["remove:10.1:eyes", "remove:10.2:eyes"]);
  });

  it("does nothing after a reply already cleared it, or for an adapter without an ack", async () => {
    const adapter = fakeAdapter();
    const ack = createReactionAck(adapter, { emoji: "eyes", platform: "slack" });
    ack.begin("slack:C1:100.1", "200.1");
    await adapter.postMessage("slack:C1:100.1", "reply");
    await flush();
    settleAckAtTurnEnd(adapter, { threadId: "slack:C1:100.1", messageId: "200.1", isDM: false });
    settleAckAtTurnEnd(fakeAdapter(), { threadId: "slack:C1:100.1", messageId: "200.1", isDM: false });
    settleAckAtTurnEnd(undefined, { threadId: "slack:C1:100.1", messageId: "200.1", isDM: false });
    await flush();
    assert.deepEqual(adapter.calls, ["add:200.1:eyes", "post:slack:C1:100.1:reply", "remove:200.1:eyes"]);
  });

  it("is what the end of a silent turn does", async () => {
    const adapter = fakeAdapter();
    const ack = createReactionAck(adapter, { emoji: "eyes", platform: "slack" });
    ack.begin("slack:C1:100.1", "200.1");
    await flush();
    const context = new Map<string, unknown>([
      ["channel", { platform: "slack", threadId: "slack:C1:100.1", messageId: "200.1", isDM: false }],
      ["__mastra_chat_channel_render", { adapter, platform: "slack", chatThread: { post: async () => undefined } }],
    ]);
    const requestContext = { get: (key: string) => context.get(key) };
    const processor = new ReplyButtonsProcessor();
    // A step that continues is not the end of the turn.
    await processor.processOutputStream({ part: { type: "step-finish", payload: { stepResult: { isContinued: true } } }, requestContext });
    await flush();
    assert.deepEqual(adapter.calls, ["add:200.1:eyes"]);
    await processor.processOutputStream({ part: { type: "step-finish", payload: { stepResult: {} } }, requestContext });
    await flush();
    assert.deepEqual(adapter.calls, ["add:200.1:eyes", "remove:200.1:eyes"]);
  });
});
