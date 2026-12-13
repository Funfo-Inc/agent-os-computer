import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import { dispatchWithoutWaiting, type InboundDispatchArgs } from "./channel-dispatch.js";
import {
  __clearChannelTurnRetries,
  rememberChannelDispatch,
  retryChannelRun,
  retryChannelTurn,
  retryableMessageId,
  retryableRun,
  type RetryingAgent,
} from "./channel-turn-retry.js";
import { RETRY_ON_NEXT_MODEL_KEY } from "./eval-model.js";

const THREAD = "line:Ucustomer1";

const AGENT = "support";

function requestContext(platform: string, threadId = THREAD) {
  const context = new Map<string, unknown>([["channel", { platform, threadId, isDM: true, messageId: "m1" }]]);
  return {
    get: (key: string) => context.get(key),
    set: (key: string, value: unknown) => void context.set(key, value),
    delete: (key: string) => context.delete(key),
  };
}

type Target = Parameters<NonNullable<RetryingAgent["sendSignal"]>>[1];

function agentThat(action: string) {
  const signals: Array<{ signal: { type: string; contents: string }; target: Target }> = [];
  let consumed = 0;
  const agent: RetryingAgent = {
    sendSignal: (signal, target) => {
      signals.push({ signal, target });
      return {
        accepted: Promise.resolve({
          action,
          ...(action === "wake"
            ? {
                output: {
                  consumeStream: async () => {
                    consumed += 1;
                  },
                },
              }
            : {}),
        }),
      };
    },
  };
  return { agent, signals, consumed: () => consumed };
}

afterEach(() => {
  __clearChannelTurnRetries();
});

describe("retryChannelTurn", () => {
  it("wakes the same thread with the same request context, as a reminder", async () => {
    const { agent, signals, consumed } = agentThat("wake");
    const rc = requestContext("line");
    rememberChannelDispatch(agent, { requestContext: rc, memory: { thread: "t1", resource: "line:Ucustomer1" } });

    // The second run reports its end under the message this dispatch carried.
    assert.equal(retryableMessageId("line", THREAD), "m1");
    assert.equal(await retryChannelTurn("line", THREAD, "try again", AGENT), "started");
    assert.equal(signals.length, 1);
    assert.deepEqual(signals[0]?.signal, { type: "system-reminder", contents: "try again" });
    assert.equal(signals[0]?.target.threadId, "t1");
    assert.equal(signals[0]?.target.resourceId, "line:Ucustomer1");
    // A newer message's run answers instead of a second one beside it.
    assert.deepEqual(signals[0]?.target.ifActive, { behavior: "discard" });
    assert.equal(signals[0]?.target.ifIdle.behavior, "wake");
    assert.equal(signals[0]?.target.ifIdle.streamOptions.requestContext, rc);
    assert.equal(consumed(), 1);
    // The second run starts on the next model of this agent's lane.
    assert.equal(rc.get(RETRY_ON_NEXT_MODEL_KEY), AGENT);
  });

  it("reports a thread that already has a run, and leaves its context unmarked", async () => {
    const { agent } = agentThat("discard");
    const rc = requestContext("line");
    rememberChannelDispatch(agent, { requestContext: rc, memory: { thread: "t1", resource: "r" } });
    assert.equal(await retryChannelTurn("line", THREAD, "try again", AGENT), "superseded");
    assert.equal(rc.get(RETRY_ON_NEXT_MODEL_KEY), undefined);
  });

  it("has nothing to retry with for a thread it never saw, or one core blocks", async () => {
    assert.equal(retryableMessageId("line", THREAD), null);
    assert.equal(await retryChannelTurn("line", THREAD, "try again", AGENT), "unavailable");
    const { agent } = agentThat("blocked");
    rememberChannelDispatch(agent, { requestContext: requestContext("line"), memory: { thread: "t1", resource: "r" } });
    assert.equal(await retryChannelTurn("line", THREAD, "try again", AGENT), "unavailable");
  });

  it("keeps nothing for platforms that don't retry", async () => {
    const { agent, signals } = agentThat("wake");
    const rc = requestContext("slack", "slack:C1:1.2");
    rememberChannelDispatch({ ...agent, id: AGENT }, { requestContext: rc, memory: { thread: "t1", resource: "r" } });
    assert.equal(await retryChannelTurn("slack", "slack:C1:1.2", "try again", AGENT), "unavailable");
    assert.equal(retryableRun(rc), null);
    assert.equal(await retryChannelRun(rc, "try again"), "unavailable");
    assert.equal(signals.length, 0);
  });

  it("is remembered by the dispatch itself", async () => {
    const { agent, signals } = agentThat("wake");
    const dispatching = {
      ...agent,
      sendMessage: () => ({
        accepted: Promise.resolve({ action: "wake", output: { consumeStream: async () => {} } }),
      }),
    };
    const args: InboundDispatchArgs = {
      signalContents: "hello",
      attributes: {},
      signalMetadata: {},
      providerOptions: undefined,
      requestContext: requestContext("line"),
      memory: { thread: "t9", resource: "line:Ucustomer1" },
    };
    assert.equal(await dispatchWithoutWaiting(dispatching, args), "sent");
    assert.equal(await retryChannelTurn("line", THREAD, "try again", AGENT), "started");
    assert.equal(signals[0]?.target.threadId, "t9");
  });
});

describe("retryChannelRun", () => {
  const LARK_THREAD = "lark:oc_group:";

  it("runs a Lark dispatch again by its own request context", async () => {
    const { agent, signals, consumed } = agentThat("wake");
    const rc = requestContext("lark", LARK_THREAD);
    rememberChannelDispatch({ ...agent, id: AGENT }, { requestContext: rc, memory: { thread: "t1", resource: "r1" } });

    assert.deepEqual(retryableRun(rc), {
      agentSlug: AGENT,
      platform: "lark",
      threadId: LARK_THREAD,
      messageId: "m1",
      retried: false,
    });
    assert.equal(await retryChannelRun(rc, "try again"), "started");
    assert.deepEqual(signals[0]?.signal, { type: "system-reminder", contents: "try again" });
    assert.equal(signals[0]?.target.threadId, "t1");
    assert.equal(signals[0]?.target.resourceId, "r1");
    assert.deepEqual(signals[0]?.target.ifActive, { behavior: "discard" });
    assert.equal(signals[0]?.target.ifIdle.streamOptions.requestContext, rc);
    assert.equal(consumed(), 1);
    // On the next model of its lane, and never a third time.
    assert.equal(rc.get(RETRY_ON_NEXT_MODEL_KEY), AGENT);
    assert.equal(retryableRun(rc)?.retried, true);
  });

  it("keeps two bots in one group apart: they share the chat thread's id", async () => {
    const a = agentThat("wake");
    const b = agentThat("wake");
    const rcA = requestContext("lark", LARK_THREAD);
    const rcB = requestContext("lark", LARK_THREAD);
    rememberChannelDispatch({ ...a.agent, id: "bot-a" }, { requestContext: rcA, memory: { thread: "ta", resource: "r" } });
    rememberChannelDispatch({ ...b.agent, id: "bot-b" }, { requestContext: rcB, memory: { thread: "tb", resource: "r" } });
    assert.equal(await retryChannelRun(rcA, "try again"), "started");
    assert.equal(a.signals.length, 1);
    assert.equal(b.signals.length, 0);
    assert.equal(rcA.get(RETRY_ON_NEXT_MODEL_KEY), "bot-a");
    assert.equal(rcB.get(RETRY_ON_NEXT_MODEL_KEY), undefined);
    // A Lark thread is never asked for by its id: that is LINE's way.
    assert.equal(retryableMessageId("lark", LARK_THREAD), null);
  });

  it("leaves the context unmarked when no second run starts", async () => {
    const { agent } = agentThat("discard");
    const rc = requestContext("lark", LARK_THREAD);
    rememberChannelDispatch({ ...agent, id: AGENT }, { requestContext: rc, memory: { thread: "t1", resource: "r" } });
    assert.equal(await retryChannelRun(rc, "try again"), "superseded");
    assert.equal(retryableRun(rc)?.retried, false);
  });

  it("has nothing for a context it never saw, or an agent without a slug", async () => {
    const rc = requestContext("lark", LARK_THREAD);
    assert.equal(retryableRun(rc), null);
    assert.equal(await retryChannelRun(rc, "try again"), "unavailable");
    const { agent, signals } = agentThat("wake");
    rememberChannelDispatch(agent, { requestContext: rc, memory: { thread: "t1", resource: "r" } });
    assert.equal(retryableRun(rc), null);
    assert.equal(signals.length, 0);
  });
});
