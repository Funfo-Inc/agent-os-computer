import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import type { RuntimeState } from "./agents.js";
import { consumeRunStream } from "./background-runs.js";
import { readBackgroundRunFile } from "./background-runs-store.js";
import type { BackgroundRunRecord } from "./background-runs-types.js";
import { backgroundRunPath } from "./background-runs-util.js";

/**
 * Stop must end a run whose tool call never returns.
 *
 * The live case (2026-09-07): a browser tool hung behind a
 * native print dialog, the stream went silent, and because the consume loop
 * only re-checked the cancel flag between reads, the user's Stop changed
 * nothing runtime-side — the run stayed `running` for 40 minutes, holding the
 * per-thread lock, and every later message on that chat died in the queue.
 * These tests pin the fix: the abort signal wins the read race.
 */

async function stateFor(runId: string, controller: AbortController): Promise<RuntimeState> {
  const root = await mkdtemp(join(tmpdir(), "run-cancel-"));
  return {
    env: { root },
    runtimeEpoch: "test-epoch",
    runRecords: new Map(),
    runControllers: new Map([[runId, controller]]),
    cancelledRuns: new Set(),
  } as unknown as RuntimeState;
}

function runningRun(runId: string): BackgroundRunRecord {
  const now = new Date().toISOString();
  return {
    version: 2,
    runId,
    runtimeEpoch: "test-epoch",
    agentSlug: "browser-test",
    messages: [],
    options: {},
    status: "running",
    attempts: 1,
    eventSeq: 0,
    createdAt: now,
    updatedAt: now,
    startedAt: now,
  } as unknown as BackgroundRunRecord;
}

/** A stream that never yields — what a wedged tool call looks like from the consume loop. */
function silentStream(): ReadableStream<unknown> {
  return new ReadableStream<unknown>({
    pull: () => new Promise<void>(() => undefined),
  });
}

function settled<T>(promise: Promise<T>, withinMs: number): Promise<"settled" | "pending"> {
  return Promise.race([
    promise.then(() => "settled" as const),
    new Promise<"pending">((resolve) => setTimeout(() => resolve("pending"), withinMs)),
  ]);
}

test("cancel ends the run even when the stream never yields a chunk", async () => {
  const runId = "run-silent";
  const controller = new AbortController();
  const state = await stateFor(runId, controller);

  const consumed = consumeRunStream(state, runningRun(runId), silentStream());
  // Before the cancel the loop is (correctly) waiting on the read.
  assert.equal(await settled(consumed, 200), "pending");

  controller.abort();
  assert.equal(await settled(consumed, 2_000), "settled");
  const result = await consumed;
  assert.equal(result.run.status, "cancelled");
  assert.equal(result.pendingAutoApprove, null);

  // The terminal status reached disk, which is what the control plane and the
  // idle sweep read — an in-memory flip alone would still leave a zombie row.
  const onDisk = await readBackgroundRunFile(backgroundRunPath(state, runId));
  assert.equal(onDisk?.status, "cancelled");
  assert.ok(onDisk?.finishedAt);
});

test("a run whose signal is already aborted is cancelled before the first read", async () => {
  const runId = "run-pre-aborted";
  const controller = new AbortController();
  controller.abort();
  const state = await stateFor(runId, controller);

  const result = await consumeRunStream(state, runningRun(runId), silentStream());
  assert.equal(result.run.status, "cancelled");
});

test("without a controller the loop still drains a finishing stream normally", async () => {
  const runId = "run-no-controller";
  const state = await stateFor(runId, new AbortController());
  (state.runControllers as Map<string, AbortController>).clear();

  const stream = new ReadableStream<unknown>({
    start(controller) {
      controller.enqueue({ type: "text-delta", payload: { text: "hi" } });
      controller.close();
    },
  });
  const result = await consumeRunStream(state, runningRun(runId), stream);
  // The consume loop leaves finalisation to its caller: status is untouched.
  assert.equal(result.run.status, "running");
  assert.equal(result.run.eventSeq, 1);
});
