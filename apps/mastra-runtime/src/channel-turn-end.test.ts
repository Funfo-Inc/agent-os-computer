import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import {
  __clearChannelTurnListeners,
  channelTurnEnded,
  channelTurnFailedToStart,
  onChannelTurnEnd,
  rerunChannelTurnAfterEnd,
  watchChannelTurn,
} from "./channel-turn-end.js";

const context = (channel: unknown) => ({ get: (key: string) => (key === "channel" ? channel : undefined) });
const larkMessage = context({ platform: "lark", messageId: "om_1" });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function outputEndingAs(status: string, finished: Promise<void> = Promise.resolve()) {
  return { status, _waitUntilFinished: () => finished };
}

beforeEach(() => __clearChannelTurnListeners());

describe("channel turn ends", () => {
  it("tells the subscriber once", () => {
    const ends: boolean[] = [];
    onChannelTurnEnd("bot", "lark", "om_1", (saved) => ends.push(saved));
    channelTurnEnded("bot", "lark", "om_1", true);
    channelTurnEnded("bot", "lark", "om_1", true);
    assert.deepEqual(ends, [true]);
  });

  it("keeps two bots in one group apart: they get the same message id", () => {
    const ended: string[] = [];
    onChannelTurnEnd("bot-a", "lark", "om_1", () => ended.push("a"));
    onChannelTurnEnd("bot-b", "lark", "om_1", () => ended.push("b"));
    channelTurnEnded("bot-b", "lark", "om_1", true);
    assert.deepEqual(ended, ["b"]);
  });

  it("stops listening when asked", () => {
    const ends: boolean[] = [];
    const stop = onChannelTurnEnd("bot", "lark", "om_1", (saved) => ends.push(saved));
    stop();
    channelTurnEnded("bot", "lark", "om_1", true);
    assert.deepEqual(ends, []);
  });

  it("drops the oldest subscriber rather than growing without end", () => {
    const ended: string[] = [];
    onChannelTurnEnd("bot", "lark", "om_oldest", () => ended.push("oldest"));
    for (let i = 0; i < 512; i += 1) onChannelTurnEnd("bot", "lark", `om_${i}`, () => undefined);
    channelTurnEnded("bot", "lark", "om_oldest", true);
    assert.deepEqual(ended, []);
  });

  it("tells every subscriber of one message, and each can stop on its own", () => {
    const ended: string[] = [];
    onChannelTurnEnd("bot", "line", "m_1", () => ended.push("hold"));
    const stopLog = onChannelTurnEnd("bot", "line", "m_1", () => ended.push("log"));
    onChannelTurnEnd("bot", "line", "m_1", () => ended.push("group"));
    stopLog();
    channelTurnEnded("bot", "line", "m_1", true);
    channelTurnEnded("bot", "line", "m_1", true);
    assert.deepEqual(ended, ["hold", "group"]);
  });

  it("a listener that throws doesn't keep the others from hearing", () => {
    const ended: string[] = [];
    onChannelTurnEnd("bot", "line", "m_1", () => {
      throw new Error("boom");
    });
    onChannelTurnEnd("bot", "line", "m_1", () => ended.push("second"));
    channelTurnEnded("bot", "line", "m_1", true);
    assert.deepEqual(ended, ["second"]);
  });

  it("survives a listener that throws", () => {
    onChannelTurnEnd("bot", "lark", "om_1", () => {
      throw new Error("boom");
    });
    assert.doesNotThrow(() => channelTurnEnded("bot", "lark", "om_1", true));
  });
});

describe("a turn that is run again", () => {
  it("keeps the failed run's end from the subscribers, who hear the second run's", () => {
    const ends: boolean[] = [];
    const reruns: boolean[] = [];
    onChannelTurnEnd("bot", "lark", "om_1", (saved) => ends.push(saved));
    rerunChannelTurnAfterEnd("bot", "lark", "om_1", (saved) => reruns.push(saved));
    channelTurnEnded("bot", "lark", "om_1", false);
    assert.deepEqual(reruns, [false]);
    assert.deepEqual(ends, [], "the turn isn't over yet");
    channelTurnEnded("bot", "lark", "om_1", true);
    assert.deepEqual(reruns, [false], "asked for once");
    assert.deepEqual(ends, [true]);
  });

  it("lets a run that was saved after all end the turn", () => {
    const ends: boolean[] = [];
    const reruns: boolean[] = [];
    onChannelTurnEnd("bot", "lark", "om_1", (saved) => ends.push(saved));
    rerunChannelTurnAfterEnd("bot", "lark", "om_1", (saved) => reruns.push(saved));
    channelTurnEnded("bot", "lark", "om_1", true);
    assert.deepEqual(reruns, [true]);
    assert.deepEqual(ends, [true]);
  });

  it("is one bot's business: the other bot in the group ends as usual", () => {
    const ends: string[] = [];
    onChannelTurnEnd("bot-a", "lark", "om_1", () => ends.push("a"));
    onChannelTurnEnd("bot-b", "lark", "om_1", () => ends.push("b"));
    rerunChannelTurnAfterEnd("bot-a", "lark", "om_1", () => undefined);
    channelTurnEnded("bot-b", "lark", "om_1", false);
    channelTurnEnded("bot-a", "lark", "om_1", false);
    assert.deepEqual(ends, ["b"]);
  });

  it("can be called off, and survives a hook that throws", () => {
    const ends: boolean[] = [];
    onChannelTurnEnd("bot", "lark", "om_1", (saved) => ends.push(saved));
    const undo = rerunChannelTurnAfterEnd("bot", "lark", "om_1", () => {
      throw new Error("never called");
    });
    undo();
    channelTurnEnded("bot", "lark", "om_1", false);
    assert.deepEqual(ends, [false]);

    rerunChannelTurnAfterEnd("bot", "lark", "om_2", () => {
      throw new Error("boom");
    });
    assert.doesNotThrow(() => channelTurnEnded("bot", "lark", "om_2", false));
  });
});

describe("watchChannelTurn", () => {
  for (const [status, saved] of [
    ["success", true],
    ["suspended", true],
    ["failed", false],
    ["tripwire", false],
  ] as const) {
    it(`a run ending as ${status} ${saved ? "was" : "wasn't"} saved`, async () => {
      const ends: boolean[] = [];
      onChannelTurnEnd("bot", "lark", "om_1", (s) => ends.push(s));
      watchChannelTurn("bot", larkMessage, outputEndingAs(status));
      await settle();
      assert.deepEqual(ends, [saved]);
    });
  }

  it("reports a run once, however many times it is handed over", async () => {
    const ends: boolean[] = [];
    const run = outputEndingAs("failed");
    watchChannelTurn("bot", larkMessage, run);
    watchChannelTurn("bot", larkMessage, run);
    onChannelTurnEnd("bot", "lark", "om_1", (s) => ends.push(s));
    // The failed run's end is taken by whoever runs the turn again; a second
    // report of the same end would reach the subscribers as the turn's.
    const reruns: boolean[] = [];
    rerunChannelTurnAfterEnd("bot", "lark", "om_1", (s) => reruns.push(s));
    await settle();
    assert.deepEqual(reruns, [false]);
    assert.deepEqual(ends, []);
  });

  it("reads a rejected finish as not saved", async () => {
    const ends: boolean[] = [];
    onChannelTurnEnd("bot", "lark", "om_1", (s) => ends.push(s));
    watchChannelTurn("bot", larkMessage, outputEndingAs("success", Promise.reject(new Error("lost"))));
    await settle();
    assert.deepEqual(ends, [false]);
  });

  it("says nothing while the run is going: a process that dies never reports", async () => {
    const ends: boolean[] = [];
    onChannelTurnEnd("bot", "lark", "om_1", (s) => ends.push(s));
    watchChannelTurn("bot", larkMessage, outputEndingAs("running", new Promise(() => undefined)));
    await settle();
    assert.deepEqual(ends, []);
  });

  it("doesn't take a teammate's run for the caller's turn", async () => {
    const ends: boolean[] = [];
    onChannelTurnEnd("bot", "lark", "om_1", (s) => ends.push(s));
    watchChannelTurn("teammate", larkMessage, outputEndingAs("success"));
    await settle();
    assert.deepEqual(ends, []);
  });

  it("ignores runs that aren't for a channel message", async () => {
    assert.doesNotThrow(() => watchChannelTurn("bot", undefined, outputEndingAs("success")));
    assert.doesNotThrow(() => watchChannelTurn("bot", context({ platform: "lark" }), outputEndingAs("success")));
    assert.doesNotThrow(() => watchChannelTurn("bot", larkMessage, null));
  });

  it("a run that never started counts as not saved", () => {
    const ends: boolean[] = [];
    onChannelTurnEnd("bot", "lark", "om_1", (s) => ends.push(s));
    channelTurnFailedToStart("bot", larkMessage);
    assert.deepEqual(ends, [false]);
  });
});
