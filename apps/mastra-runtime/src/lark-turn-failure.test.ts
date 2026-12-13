import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import {
  __clearChannelTurnListeners,
  channelTurnEnded,
  onChannelTurnEnd,
} from "./channel-turn-end.js";
import {
  __clearChannelTurnRetries,
  rememberChannelDispatch,
  type RetryingAgent,
} from "./channel-turn-retry.js";
import { RETRY_ON_NEXT_MODEL_KEY } from "./eval-model.js";
import { LARK_RETRY_NOTE, retryFailedLarkTurn } from "./lark-turn-failure.js";

const AGENT = "deal-manager";
const THREAD = "lark:oc_group:";
const FAST = { settleMs: 0, noEndMs: 40 };

function requestContext(platform = "lark", messageId: string | null = "om_1") {
  const context = new Map<string, unknown>([["channel", { platform, threadId: THREAD, isDM: false, messageId }]]);
  return {
    get: (key: string) => context.get(key),
    set: (key: string, value: unknown) => void context.set(key, value),
    delete: (key: string) => context.delete(key),
  };
}

type Target = Parameters<NonNullable<RetryingAgent["sendSignal"]>>[1];

/** An agent whose thread answers a wake with `action`. */
function agentThat(action: string) {
  const signals: Array<{ contents: string; target: Target }> = [];
  const agent: RetryingAgent = {
    id: AGENT,
    sendSignal: (signal, target) => {
      signals.push({ contents: signal.contents, target });
      return {
        accepted: Promise.resolve({
          action,
          ...(action === "wake" ? { output: { consumeStream: async () => undefined } } : {}),
        }),
      };
    },
  };
  return { agent, signals };
}

/** A dispatched Lark turn, its turn-end subscriber, and what `giveUp` was called with. */
function failedTurn(action: string, platform = "lark", messageId: string | null = "om_1") {
  const { agent, signals } = agentThat(action);
  const rc = requestContext(platform, messageId);
  rememberChannelDispatch(agent, { requestContext: rc, memory: { thread: "t1", resource: "r1" } });
  const ends: boolean[] = [];
  if (messageId) onChannelTurnEnd(AGENT, platform, messageId, (saved) => ends.push(saved));
  let gaveUp = 0;
  const giveUp = () => {
    gaveUp += 1;
  };
  return { rc, signals, ends, giveUp, gaveUp: () => gaveUp };
}

const wait = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));

afterEach(() => {
  __clearChannelTurnRetries();
  __clearChannelTurnListeners();
});

describe("retryFailedLarkTurn", () => {
  it("runs the turn again once the failed run has ended, on the next model, and tells nobody the turn ended", async () => {
    const turn = failedTurn("wake");
    assert.equal(retryFailedLarkTurn(turn.rc, "terminated", turn.giveUp, FAST), true);
    assert.equal(turn.signals.length, 0, "not while the failed run is still going");

    channelTurnEnded(AGENT, "lark", "om_1", false);
    await wait();
    assert.equal(turn.signals.length, 1);
    assert.equal(turn.signals[0]?.contents, LARK_RETRY_NOTE);
    assert.equal(turn.signals[0]?.target.threadId, "t1");
    assert.equal(turn.signals[0]?.target.ifIdle.streamOptions.requestContext, turn.rc);
    assert.equal(turn.rc.get(RETRY_ON_NEXT_MODEL_KEY), AGENT);
    assert.deepEqual(turn.ends, [], "the turn ends with its second run");
    assert.equal(turn.gaveUp(), 0);

    // The second run's end is the turn's.
    channelTurnEnded(AGENT, "lark", "om_1", true);
    assert.deepEqual(turn.ends, [true]);
    await wait(60);
    assert.equal(turn.gaveUp(), 0, "the no-end wait was called off");
  });

  it("retries a run once: the second failure is shown", async () => {
    const turn = failedTurn("wake");
    assert.equal(retryFailedLarkTurn(turn.rc, "terminated", turn.giveUp, FAST), true);
    channelTurnEnded(AGENT, "lark", "om_1", false);
    await wait();
    assert.equal(retryFailedLarkTurn(turn.rc, "terminated", turn.giveUp, FAST), false);
    channelTurnEnded(AGENT, "lark", "om_1", false);
    await wait();
    assert.equal(turn.signals.length, 1);
    assert.deepEqual(turn.ends, [false]);
  });

  it("leaves a newer message's run to answer, and ends the turn for its subscribers", async () => {
    const turn = failedTurn("discard");
    assert.equal(retryFailedLarkTurn(turn.rc, "terminated", turn.giveUp, FAST), true);
    channelTurnEnded(AGENT, "lark", "om_1", false);
    await wait();
    assert.equal(turn.signals.length, 1);
    assert.deepEqual(turn.ends, [false]);
    assert.equal(turn.gaveUp(), 0, "the newer run answers; no error on top of it");
    assert.equal(turn.rc.get(RETRY_ON_NEXT_MODEL_KEY), undefined);
  });

  it("shows the error after all when no second run can be started", async () => {
    const turn = failedTurn("blocked");
    assert.equal(retryFailedLarkTurn(turn.rc, "terminated", turn.giveUp, FAST), true);
    channelTurnEnded(AGENT, "lark", "om_1", false);
    await wait();
    assert.deepEqual(turn.ends, [false]);
    assert.equal(turn.gaveUp(), 1);
  });

  it("shows the error when the failed run's end is never reported, and stops waiting for it", async () => {
    const turn = failedTurn("wake");
    assert.equal(retryFailedLarkTurn(turn.rc, "terminated", turn.giveUp, FAST), true);
    await wait(80);
    assert.equal(turn.gaveUp(), 1);
    assert.equal(turn.signals.length, 0);
    // A late end is an ordinary end.
    channelTurnEnded(AGENT, "lark", "om_1", false);
    await wait();
    assert.deepEqual(turn.ends, [false]);
    assert.equal(turn.signals.length, 0);
  });

  it("does nothing more when the run was saved after all", async () => {
    const turn = failedTurn("wake");
    assert.equal(retryFailedLarkTurn(turn.rc, "terminated", turn.giveUp, FAST), true);
    channelTurnEnded(AGENT, "lark", "om_1", true);
    await wait(80);
    assert.deepEqual(turn.ends, [true]);
    assert.equal(turn.signals.length, 0);
    assert.equal(turn.gaveUp(), 0);
  });

  it("leaves a refusal, and a shared key the agent isn't approved for, as they are", () => {
    for (const raw of [
      "This request was flagged for cyber_policy",
      "deal-manager isn't approved to use this agent computer's shared OpenAI key",
    ]) {
      const turn = failedTurn("wake");
      assert.equal(retryFailedLarkTurn(turn.rc, raw, turn.giveUp, FAST), false, raw);
      channelTurnEnded(AGENT, "lark", "om_1", false);
      assert.deepEqual(turn.ends, [false], raw);
    }
  });

  it("is for a dispatched Lark run with a message to answer, and nothing else", () => {
    const never = failedTurn("wake");
    assert.equal(retryFailedLarkTurn(requestContext(), "terminated", never.giveUp, FAST), false, "never dispatched");
    const line = failedTurn("wake", "line");
    assert.equal(retryFailedLarkTurn(line.rc, "terminated", line.giveUp, FAST), false, "LINE has its own");
    const noMessage = failedTurn("wake", "lark", null);
    assert.equal(retryFailedLarkTurn(noMessage.rc, "terminated", noMessage.giveUp, FAST), false, "no message id");
    assert.equal(retryFailedLarkTurn(null, "terminated", never.giveUp, FAST), false);
  });

  it("survives a giveUp that throws", async () => {
    const turn = failedTurn("blocked");
    assert.equal(
      retryFailedLarkTurn(
        turn.rc,
        "terminated",
        () => {
          throw new Error("lark refused");
        },
        FAST,
      ),
      true,
    );
    channelTurnEnded(AGENT, "lark", "om_1", false);
    await wait();
    assert.deepEqual(turn.ends, [false]);
  });
});
