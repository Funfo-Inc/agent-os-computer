/**
 * Pins the core contract agent-activity.ts reads on a real Agent: a streamed
 * run's output reports `status === "running"` until the stream ends, and
 * `_waitUntilFinished()` resolves when it does — on a normal finish, on an
 * abort, and on the runs core starts by itself for a channel message (a woken
 * idle thread, and a queued group mention drained after it). The model holds
 * each answer until the test releases it, so "busy" is observed mid-run rather
 * than inferred.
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
import { onChannelTurnEnd } from "./channel-turn-end.js";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

/** A model whose every answer starts, then waits for `release()` to finish. */
function heldModel() {
  const releases: Array<() => void> = [];
  const model = new MockLanguageModelV3({
    doStream: async ({ abortSignal }) => {
      const released = new Promise<void>((resolve) => releases.push(resolve));
      return {
        stream: new ReadableStream({
          async start(controller) {
            controller.enqueue({ type: "stream-start", warnings: [] });
            controller.enqueue({ type: "text-start", id: "t" });
            controller.enqueue({ type: "text-delta", id: "t", delta: "working" });
            await Promise.race([
              released,
              new Promise((resolve) => abortSignal?.addEventListener("abort", resolve, { once: true })),
            ]);
            if (abortSignal?.aborted) {
              controller.error(Object.assign(new Error("aborted"), { name: "AbortError" }));
              return;
            }
            controller.enqueue({ type: "text-end", id: "t" });
            controller.enqueue({ type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage });
            controller.close();
          },
        }),
      } as never;
    },
  });
  return { model, release: () => releases.shift()?.(), answers: () => releases.length };
}

const activity = new AgentActivity();
installAgentActivityTracking(activity);

function agentWith(model: MockLanguageModelV3) {
  return new Agent({ id: "sales", name: "sales", instructions: "Answer.", model: model as never });
}

/** An agent with memory under a Mastra instance — what a channel message reaches. */
function channelAgent(model: MockLanguageModelV3) {
  const storage = new LibSQLStore({ id: "agent-activity-test", url: ":memory:" });
  const agent = new Agent({
    id: "lark-bot",
    name: "lark-bot",
    instructions: "Answer.",
    model: model as never,
    memory: new Memory({ storage }),
  });
  new Mastra({ agents: { "lark-bot": agent }, storage, logger: false });
  return agent;
}

function inbound(text: string, isDM: boolean, messageId?: string): InboundDispatchArgs {
  const requestContext = new RequestContext();
  requestContext.set("channel", { platform: "lark", isDM, messageId });
  return {
    signalContents: text,
    attributes: {},
    signalMetadata: {},
    providerOptions: undefined,
    requestContext: requestContext as never,
    memory: { thread: `lark-${isDM ? "dm" : "group"}`, resource: "lark-user" },
  };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !check(); i += 1) await settled();
}

test("an agent counts as busy for exactly as long as its stream runs", async () => {
  const { model, release } = heldModel();
  const output = await agentWith(model).stream([{ role: "user", content: "go" }]);
  const drained = output.consumeStream();

  await settled();
  assert.deepEqual(activity.busyAgentIds(), ["sales"]);

  release();
  await drained;
  await settled();
  assert.equal(output.status, "success");
  assert.deepEqual(activity.busyAgentIds(), []);
});

test("a stopped run stops counting", async () => {
  const { model } = heldModel();
  const controller = new AbortController();
  const output = await agentWith(model).stream([{ role: "user", content: "go" }], {
    abortSignal: controller.signal,
  });
  const drained = output.consumeStream().catch(() => undefined);

  await settled();
  assert.deepEqual(activity.busyAgentIds(), ["sales"]);

  controller.abort();
  await drained;
  await settled();
  assert.deepEqual(activity.busyAgentIds(), []);
});

test("a channel DM counts while the run core woke for it works", async () => {
  const { model, release, answers } = heldModel();
  const agent = channelAgent(model);

  assert.equal(await dispatchWithoutWaiting(agent as never, inbound("hello", true)), "sent");
  await until(() => answers() === 1);
  assert.deepEqual(activity.busyAgentIds(), ["lark-bot"]);

  release();
  await until(() => activity.busyAgentIds().length === 0);
  assert.deepEqual(activity.busyAgentIds(), []);
});

test("a queued group mention keeps the agent busy until it has been answered too", async () => {
  const { model, release, answers } = heldModel();
  const agent = channelAgent(model);

  assert.equal(await dispatchWithoutWaiting(agent as never, inbound("first", false)), "queued");
  await until(() => answers() === 1);
  assert.equal(await dispatchWithoutWaiting(agent as never, inbound("second", false)), "queued");

  // The first answer ends; core drains the queued mention into a run of its own.
  release();
  await until(() => answers() === 1);
  await settled();
  assert.deepEqual(activity.busyAgentIds(), ["lark-bot"]);

  release();
  await until(() => activity.busyAgentIds().length === 0);
  assert.deepEqual(activity.busyAgentIds(), []);
});

test("a channel turn reports its end once its messages are in memory", async () => {
  const { model, release, answers } = heldModel();
  const agent = channelAgent(model);
  const ends: boolean[] = [];
  onChannelTurnEnd("lark-bot", "lark", "om_saved", (saved) => ends.push(saved));

  await dispatchWithoutWaiting(agent as never, inbound("hello", false, "om_saved"));
  await until(() => answers() === 1);
  await settled();
  assert.deepEqual(ends, [], "no end while the model is still answering");

  release();
  await until(() => ends.length === 1);
  assert.deepEqual(ends, [true]);
  const memory = await agent.getMemory();
  const { messages } = await memory!.recall({ threadId: "lark-group", resourceId: "lark-user" });
  assert.ok(
    messages.some((m) => m.role === "assistant"),
    `the reply is saved by the time the end is reported, got: ${messages.map((m) => m.role).join(",")}`,
  );
});

test("each queued group mention reports its own turn's end", async () => {
  const { model, release, answers } = heldModel();
  const agent = channelAgent(model);
  const ended: string[] = [];
  onChannelTurnEnd("lark-bot", "lark", "om_first", () => ended.push("first"));
  onChannelTurnEnd("lark-bot", "lark", "om_second", () => ended.push("second"));

  await dispatchWithoutWaiting(agent as never, inbound("first", false, "om_first"));
  await until(() => answers() === 1);
  await dispatchWithoutWaiting(agent as never, inbound("second", false, "om_second"));

  release();
  await until(() => ended.length === 1);
  assert.deepEqual(ended, ["first"], "the queued mention is still to come");

  await until(() => answers() === 1);
  release();
  await until(() => ended.length === 2);
  assert.deepEqual(ended, ["first", "second"]);
});

test("a run the model fails reports an end that wasn't saved", async () => {
  const model = new MockLanguageModelV3({
    doStream: async () => {
      throw new Error("model down");
    },
  });
  const agent = channelAgent(model);
  const ends: boolean[] = [];
  onChannelTurnEnd("lark-bot", "lark", "om_failed", (saved) => ends.push(saved));

  await dispatchWithoutWaiting(agent as never, inbound("hello", false, "om_failed")).catch(() => undefined);
  await until(() => ends.length === 1);
  assert.deepEqual(ends, [false]);
});

test("a run counts from the call, before core has an output to ask", async () => {
  const { model, release } = heldModel();
  const agent = agentWith(model);
  const pending = agent.stream([{ role: "user", content: "go" }]);
  assert.equal(activity.runCount() >= 1, true);

  const output = await pending;
  const drained = output.consumeStream();
  await settled();
  release();
  await drained;
  await settled();
  assert.equal(activity.runCount(), 0);
});
