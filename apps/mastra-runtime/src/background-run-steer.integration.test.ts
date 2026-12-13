/**
 * Steering a running chat reply, against a real Agent (background-run-steer.ts).
 *
 * Pins what the web app relies on:
 *
 *   - a message steered mid-answer is read by the loop at its next step, shows
 *     up in the run's event log as `data-user-message` under the id it was
 *     sent with, and is stored as a `signal` row of type `user`;
 *   - a message the loop never read is withdrawn and named in the log, and
 *     core does not answer it in a run of its own;
 *   - and the core behavior that makes the withdrawal necessary: left in the
 *     queue, an unread message starts a run nothing here would show.
 *
 * The model holds each answer until the test releases it, so "mid-answer" is
 * a fact of the test rather than a matter of timing.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Mastra } from "@mastra/core";
import { Agent } from "@mastra/core/agent";
import { LibSQLStore } from "@mastra/libsql";
import { Memory } from "@mastra/memory";
import { MockLanguageModelV3 } from "ai/test";

import type { RuntimeState } from "./agents.js";
import { __clearRunSteering, closeRunSteering, endRunSteering, steerRun, type SteerAgent } from "./background-run-steer.js";
import { consumeRunStream, startRunSteering, type BackgroundStreamOutput } from "./background-runs.js";
import { listRunEvents } from "./background-runs-store.js";
import type { BackgroundRunRecord } from "./background-runs-types.js";
import { framesOfPayload } from "./background-runs-util.js";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

/** A model whose every answer starts, then waits for `release()` to finish. */
function heldModel() {
  const releases: Array<() => void> = [];
  const prompts: string[] = [];
  const model = new MockLanguageModelV3({
    doStream: async ({ abortSignal, prompt }) => {
      prompts.push(JSON.stringify(prompt));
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
  let next = 0;
  return {
    model,
    /** Let the oldest answer still held finish. */
    release: () => releases[next++]?.(),
    answers: () => releases.length,
    prompts,
  };
}

function chatAgent(model: MockLanguageModelV3) {
  const storage = new LibSQLStore({ id: `steer-test-${randomUUID()}`, url: ":memory:" });
  const memory = new Memory({ storage });
  const agent = new Agent({ id: "helper", name: "helper", instructions: "Answer.", model: model as never, memory });
  new Mastra({ agents: { helper: agent }, storage, logger: false });
  return { agent, memory };
}

async function stateFor(runId: string, controller: AbortController): Promise<RuntimeState> {
  const root = await mkdtemp(join(tmpdir(), "run-steer-"));
  return {
    env: { root },
    runtimeEpoch: "test-epoch",
    runRecords: new Map(),
    runControllers: new Map([[runId, controller]]),
    cancelledRuns: new Set(),
    mastraRunToRecord: new Map(),
  } as unknown as RuntimeState;
}

function runningRun(runId: string, thread: string, resource: string): BackgroundRunRecord {
  const now = new Date().toISOString();
  return {
    version: 2,
    runId,
    runtimeEpoch: "test-epoch",
    agentSlug: "helper",
    messages: [],
    options: { memory: { thread, resource } },
    status: "running",
    attempts: 1,
    eventSeq: 0,
    createdAt: now,
    updatedAt: now,
    startedAt: now,
  } as unknown as BackgroundRunRecord;
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !check(); i += 1) await settled();
}

/** Start a reply the way `processBackgroundRun` does, up to the consume loop. */
async function startReply() {
  __clearRunSteering();
  const held = heldModel();
  const { agent, memory } = chatAgent(held.model);
  const runId = `run-${randomUUID()}`;
  const thread = `thread-${randomUUID()}`;
  const resource = "user-1";
  const controller = new AbortController();
  const state = await stateFor(runId, controller);
  const run = runningRun(runId, thread, resource);
  const output = (await agent.stream([{ role: "user", content: "go" }], {
    memory: { thread, resource },
    abortSignal: controller.signal,
  })) as unknown as BackgroundStreamOutput;
  startRunSteering(run, agent as unknown as SteerAgent, output);
  const consumed = consumeRunStream(state, run, output.fullStream!);
  await until(() => held.answers() === 1);
  return { ...held, agent, memory, runId, thread, resource, controller, state, consumed };
}

/** Every agent-stream frame the run logged, in order. */
async function loggedFrames(state: RuntimeState, runId: string): Promise<Array<Record<string, unknown>>> {
  const frames: Array<Record<string, unknown>> = [];
  let after = 0;
  for (;;) {
    const page = await listRunEvents(state, runId, after);
    for (const event of page.events) {
      for (const frame of framesOfPayload(event.payload)) frames.push(frame as Record<string, unknown>);
    }
    if (!page.hasMore) return frames;
    after = page.lastSeq;
  }
}

test("a message steered mid-answer is read at the next step and logged where it was read", async () => {
  const reply = await startReply();
  const id = randomUUID();

  assert.deepEqual(await steerRun(reply.runId, { id, content: "change of plan" }), {
    delivered: true,
    signalId: id,
  });
  // Still the first answer: the loop reads the message after this step, not during it.
  assert.equal(reply.answers(), 1);

  reply.release();
  await until(() => reply.answers() === 2);
  // The second model call carries the steered message.
  assert.match(reply.prompts[1] ?? "", /change of plan/);
  reply.release();
  await reply.consumed;

  const frames = await loggedFrames(reply.state, reply.runId);
  const steered = frames.filter((frame) => frame.type === "data-user-message");
  assert.equal(steered.length, 1);
  const data = steered[0]?.data as { id: string; contents: unknown };
  assert.equal(data.id, id);
  assert.equal(data.contents, "change of plan");
  // In emission order: first answer, the message, the answer to it.
  const order = frames
    .map((frame) => frame.type)
    .filter((type) => type === "text-delta" || type === "data-user-message");
  assert.deepEqual(order, ["text-delta", "data-user-message", "text-delta"]);
  assert.equal(frames.some((frame) => frame.type === "data-steer-withdrawn"), false);
  assert.deepEqual(endRunSteering(reply.runId), []);

  // Stored under the same id, as the row the web transcript maps to a user bubble.
  await settled();
  const { messages } = await reply.memory.recall({ threadId: reply.thread, resourceId: reply.resource });
  const stored = messages.find((message) => message.id === id) as
    | { role: string; type?: string }
    | undefined;
  assert.equal(stored?.role, "signal");
  assert.equal(stored?.type, "user");
});

test("Stop withdraws a steer the loop has not read, and core starts no run for it", async () => {
  const reply = await startReply();
  const id = randomUUID();
  assert.equal((await steerRun(reply.runId, { id, content: "too late" })).delivered, true);

  // What `cancelBackgroundRun` does: withdraw, then abort.
  closeRunSteering(reply.runId);
  reply.controller.abort();
  const result = await reply.consumed;
  assert.equal(result.run.status, "cancelled");

  const frames = await loggedFrames(reply.state, reply.runId);
  const withdrawn = frames.filter((frame) => frame.type === "data-steer-withdrawn");
  assert.deepEqual(
    withdrawn.map((frame) => (frame.data as { ids: string[] }).ids),
    [[id]],
  );
  // Named before the status that closes the log, so every reader sees it.
  const { events } = await listRunEvents(reply.state, reply.runId, 0);
  assert.equal(events.at(-1)?.type, "status");
  assert.match(events.at(-1)?.payload ?? "", /"cancelled"/);
  assert.match(events.at(-2)?.payload ?? "", /data-steer-withdrawn/);
  assert.equal(frames.some((frame) => frame.type === "data-user-message"), false);
  assert.deepEqual(endRunSteering(reply.runId), []);

  // No second model call: the message went back to the sender, not to a hidden run.
  await settled();
  await settled();
  assert.equal(reply.answers(), 1);
  // And the run takes no more steers.
  assert.deepEqual(await steerRun(reply.runId, { id: randomUUID(), content: "later" }), {
    delivered: false,
    reason: "not_running",
  });
});

test("a steer that arrives as the reply ends is read or withdrawn, never answered out of sight", async () => {
  // The window the three withdraw moments close: the loop has made its last
  // read, the run has not settled yet. Sent at several points across it, the
  // message must each time end up in exactly one place.
  for (const hops of [0, 1, 2, 5, 20]) {
    const reply = await startReply();
    const id = randomUUID();
    reply.release();
    // Turns of the event loop, not milliseconds: the window is that narrow.
    for (let i = 0; i < hops; i += 1) await new Promise((resolve) => setImmediate(resolve));
    const answer = await steerRun(reply.runId, { id, content: "one more thing" });
    // The message may have been read: let that step's answer through too.
    await settled();
    reply.release();
    await reply.consumed;
    await settled();

    const frames = await loggedFrames(reply.state, reply.runId);
    const read = frames.some(
      (frame) => frame.type === "data-user-message" && (frame.data as { id: string }).id === id,
    );
    const withdrawn = frames.some(
      (frame) => frame.type === "data-steer-withdrawn" && (frame.data as { ids: string[] }).ids.includes(id),
    );
    const label = `${hops} turns after the model finished`;    if (answer.delivered) {
      assert.equal(Number(read) + Number(withdrawn), 1, `${label}: read or withdrawn, exactly one`);
    } else {
      assert.equal(read, false, `${label}: a refused steer is not read`);
    }
    assert.deepEqual(endRunSteering(reply.runId), [], `${label}: nothing left unaccounted for`);
    // One model call for the reply, one more only if the message was read.
    assert.equal(reply.answers(), read ? 2 : 1, `${label}: no run of core's own`);
  }
});

test("why the withdrawal exists: core answers a queued message in a run of its own", async () => {
  const reply = await startReply();
  // Straight to core, around the bookkeeping: nothing withdraws this one.
  const sent = (reply.agent as unknown as Required<SteerAgent>).sendMessage(
    { contents: "left in the queue", id: randomUUID() },
    {
      resourceId: reply.resource,
      threadId: reply.thread,
      ifActive: { behavior: "deliver" },
      ifIdle: { behavior: "discard" },
    },
  );
  assert.equal((await sent.accepted).action, "deliver");

  reply.controller.abort();
  await reply.consumed;
  // The aborted reply is over, and a second model call starts anyway.
  await until(() => reply.answers() === 2);
  assert.equal(reply.answers(), 2);
  reply.release();
  reply.release();
  await settled();
});
