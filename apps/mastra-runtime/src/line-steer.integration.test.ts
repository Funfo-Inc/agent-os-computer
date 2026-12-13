/**
 * Pins the core contract line-steer.ts stands on, with a real Agent: a message
 * sent to a 1-on-1 chat while its turn runs joins that turn between two
 * steps, the step hook sees it as a new customer message in the conversation
 * (its per-turn state carried over from the step before), and the note it
 * adds reaches the next model call together with the new message. And a turn
 * that starts right after a reply went out is told so on its first call. In a
 * group, a member's follow-up mention joins only their own turn.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Mastra } from "@mastra/core";
import { Agent } from "@mastra/core/agent";
import { RequestContext } from "@mastra/core/request-context";
import { LibSQLStore } from "@mastra/libsql";
import { Memory } from "@mastra/memory";
import { MockLanguageModelV3 } from "ai/test";

import { AgentActivity, installAgentActivityTracking } from "./agent-activity.js";
import { dispatchWithoutWaiting, type InboundDispatchArgs } from "./channel-dispatch.js";
import { onChannelTurnEnd, runningChannelTurn } from "./channel-turn-end.js";
import { LINE_JOINED_NOTE, LineSteerNotes, type LineReplies } from "./line-steer.js";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

installAgentActivityTracking(new AgentActivity());

const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !check(); i += 1) await settled();
}

type Call = { prompt: string };

/** A model whose first call waits for `gate` before it finishes its answer. */
function gatedModel(calls: Call[], gate: Promise<void>) {
  return new MockLanguageModelV3({
    doStream: async ({ prompt }) => {
      calls.push({ prompt: JSON.stringify(prompt) });
      const call = calls.length;
      return {
        stream: new ReadableStream({
          async start(controller) {
            controller.enqueue({ type: "stream-start", warnings: [] });
            controller.enqueue({ type: "text-start", id: "t" });
            controller.enqueue({ type: "text-delta", id: "t", delta: call === 1 ? "営業時間は10時からです。" : "どちらも承知しました。" });
            if (call === 1) await gate;
            controller.enqueue({ type: "text-end", id: "t" });
            controller.enqueue({ type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage });
            controller.close();
          },
        }),
      } as never;
    },
  });
}

function fakeReplies(lastSent: number | null) {
  const log: string[] = [];
  const replies: LineReplies = {
    withStaff: () => false,
    lastSentTime: () => lastSent,
    settleHeld: async () => {
      log.push("settle");
    },
    dropHeldText: () => {
      log.push("drop");
      return 1;
    },
  };
  return { replies, log };
}

function supportAgent(model: MockLanguageModelV3, replies: LineReplies, now: () => number) {
  const storage = new LibSQLStore({ id: "line-steer-test", url: ":memory:" });
  const agent = new Agent({
    id: "support",
    name: "support",
    instructions: "Answer.",
    model: model as never,
    memory: new Memory({ storage }),
    errorProcessorDefaults: false,
    // Built per run from the request context, as agents.ts does.
    inputProcessors: () => [new LineSteerNotes({ agentSlug: "support", replies: () => replies, now })],
  } as never);
  new Mastra({ agents: { support: agent }, storage, logger: false });
  return agent;
}

function dispatchArgs(thread: string, text: string, messageId: string): InboundDispatchArgs {
  const requestContext = new RequestContext();
  requestContext.set("channel", { platform: "line", isDM: true, threadId: `line:${thread}`, messageId });
  return {
    signalContents: text,
    attributes: {},
    signalMetadata: {},
    providerOptions: undefined,
    requestContext: requestContext as never,
    memory: { thread: `line-dm-${thread}`, resource: `line:${thread}` },
  };
}

test("a message that joins a running turn drops the held words and asks for one reply", async () => {
  const calls: Call[] = [];
  let open = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const { replies, log } = fakeReplies(null);
  const agent = supportAgent(gatedModel(calls, gate), replies, Date.now);

  const ends: boolean[] = [];
  onChannelTurnEnd("support", "line", "m1", (saved) => ends.push(saved));
  assert.equal(await dispatchWithoutWaiting(agent as never, dispatchArgs("Ucustomer1", "何時から開いてますか？", "m1")), "sent");
  await until(() => calls.length === 1);
  // No note on the first call: nothing was sent to this chat before.
  assert.doesNotMatch(calls[0]?.prompt ?? "", /The customer wrote again/);

  // The customer writes again while the first answer is still being written.
  assert.equal(await dispatchWithoutWaiting(agent as never, dispatchArgs("Ucustomer1", "駐車場はありますか？", "m2")), "sent");
  open();
  await until(() => ends.length === 1);

  assert.equal(calls.length, 2, "the joined message gets a second step in the same turn");
  assert.deepEqual(ends, [true]);
  const second = calls[1]?.prompt ?? "";
  assert.ok(second.includes(LINE_JOINED_NOTE.slice(0, 60)), "the second call carries the note");
  assert.match(second, /駐車場はありますか/);
  // The words already held were dropped only after the posts had settled.
  assert.deepEqual(log, ["settle", "drop"]);
});

test("a turn that starts seconds after a reply went out is told so", async () => {
  const calls: Call[] = [];
  const now = 1_000_000;
  const { replies, log } = fakeReplies(now - 8_000);
  const agent = supportAgent(gatedModel(calls, Promise.resolve()), replies, () => now);

  const ends: boolean[] = [];
  onChannelTurnEnd("support", "line", "m3", (saved) => ends.push(saved));
  await dispatchWithoutWaiting(agent as never, dispatchArgs("Ucustomer2", "ありがとう", "m3"));
  await until(() => ends.length === 1);

  assert.equal(calls.length, 1);
  assert.match(calls[0]?.prompt ?? "", /reached the customer 8 seconds before this message came in/);
  assert.deepEqual(log, [], "nothing held is touched when no message joined");
});

test("in a group, a member's follow-up mention joins their own turn and another member's waits for its own", async () => {
  const calls: Call[] = [];
  let open = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const { replies, log } = fakeReplies(Date.now() - 2_000);
  const agent = supportAgent(gatedModel(calls, gate), replies, Date.now);
  const group = "Cgroup1";
  const mention = (userId: string, text: string, messageId: string) => {
    const dispatched = dispatchArgs(group, text, messageId);
    (dispatched.requestContext as unknown as RequestContext).set("channel", {
      platform: "line",
      isDM: false,
      threadId: `line:${group}`,
      userId,
      messageId,
    });
    return dispatched;
  };

  const ends: string[] = [];
  onChannelTurnEnd("support", "line", "g1", (saved) => ends.push(`g1:${saved}`));
  onChannelTurnEnd("support", "line", "g3", (saved) => ends.push(`g3:${saved}`));
  assert.equal(await dispatchWithoutWaiting(agent as never, mention("Ualice", "@bot 何時から開いてますか？", "g1")), "queued");
  await until(() => calls.length === 1);
  const running = runningChannelTurn("support", "line", `line:${group}`);
  assert.equal(running?.userId, "Ualice");
  assert.equal(typeof running?.runId, "string", "the run reports its id, so a misrouted mention can be caught");
  // No "recent reply" note in a group: the last reply may have gone to someone else.
  assert.doesNotMatch(calls[0]?.prompt ?? "", /reached the customer/);

  assert.equal(await dispatchWithoutWaiting(agent as never, mention("Ualice", "@bot 駐車場はありますか？", "g2")), "sent");
  assert.equal(await dispatchWithoutWaiting(agent as never, mention("Ubob", "@bot 予約できますか？", "g3")), "queued");
  open();
  await until(() => ends.length === 2);

  assert.deepEqual(ends, ["g1:true", "g3:true"]);
  assert.equal(calls.length, 3);
  // Alice's follow-up joined her turn: one more step there, with the note.
  assert.ok((calls[1]?.prompt ?? "").includes(LINE_JOINED_NOTE.slice(0, 60)));
  assert.match(calls[1]?.prompt ?? "", /駐車場はありますか/);
  assert.doesNotMatch(calls[1]?.prompt ?? "", /予約できますか/);
  // Bob's mention got its own turn, without the note.
  assert.match(calls[2]?.prompt ?? "", /予約できますか/);
  assert.ok(!(calls[2]?.prompt ?? "").includes(LINE_JOINED_NOTE.slice(0, 60)));
  assert.deepEqual(log, ["settle", "drop"]);
});

