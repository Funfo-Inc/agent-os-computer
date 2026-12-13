import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import type { RuntimeState } from "./agents.js";
import { selectRunnableBackgroundRuns } from "./background-runs.js";
import { persistBackgroundRun, readBackgroundRunFile } from "./background-runs-store.js";
import type { BackgroundRunRecord } from "./background-runs-types.js";
import { backgroundRunPath } from "./background-runs-util.js";

/**
 * A run that waited past the slot timeout must start when a slot opens for
 * it, not die on that pass.
 *
 * The live case (2026-11-17): the server's heap was over its
 * watermark, so only one reply ran at a time. Nothing looks at the queue
 * while runs are held back; the first pass after the running reply ended
 * checked expiry before picking, and failed five messages that had waited
 * 157–340 s at the exact moment each could have started.
 */

const OVERDUE_MS = 300_000; // past the 120 s slot timeout

async function freshState(): Promise<RuntimeState> {
  const root = await mkdtemp(join(tmpdir(), "run-select-"));
  return {
    env: { root },
    runtimeEpoch: "test-epoch",
    rows: [],
    runRecords: new Map(),
    runControllers: new Map(),
    cancelledRuns: new Set(),
  } as unknown as RuntimeState;
}

async function queue(
  state: RuntimeState,
  runId: string,
  opts: { agedMs: number; agent?: string; thread?: string },
): Promise<void> {
  const createdAt = new Date(Date.now() - opts.agedMs).toISOString();
  await persistBackgroundRun(state, {
    version: 2,
    runId,
    runtimeEpoch: "test-epoch",
    agentSlug: opts.agent ?? `agent-${runId}`,
    messages: [],
    options: opts.thread ? { memory: { thread: opts.thread } } : {},
    status: "queued",
    attempts: 0,
    eventSeq: 0,
    createdAt,
    updatedAt: createdAt,
  } as unknown as BackgroundRunRecord);
}

const pick = (state: RuntimeState, capacity: number, activeLockKeys = new Set<string>()) =>
  selectRunnableBackgroundRuns(state, capacity, new Map(), activeLockKeys, new Map(), new Map());

const onDisk = (state: RuntimeState, runId: string) => readBackgroundRunFile(backgroundRunPath(state, runId));

test("a run that outwaited the slot timeout starts when a slot opens", async () => {
  const state = await freshState();
  await queue(state, "waited", { agedMs: OVERDUE_MS });

  const selected = await pick(state, 1);
  assert.deepEqual(selected.map((run) => run.runId), ["waited"]);
  assert.equal((await onDisk(state, "waited"))?.status, "queued");
});

test("an overdue run the pass had no room for still fails", async () => {
  const state = await freshState();
  await queue(state, "older", { agedMs: OVERDUE_MS + 60_000 });
  await queue(state, "newer", { agedMs: OVERDUE_MS });

  const selected = await pick(state, 1);
  assert.deepEqual(selected.map((run) => run.runId), ["older"]);
  const failed = await onDisk(state, "newer");
  assert.equal(failed?.status, "failed");
  assert.match(failed?.lastError ?? "", /^queue_timeout: waited \d+s without a runtime slot$/);
});

test("a run inside the timeout that wasn't picked keeps waiting", async () => {
  const state = await freshState();
  await queue(state, "first", { agedMs: 30_000 });
  await queue(state, "second", { agedMs: 20_000 });

  const selected = await pick(state, 1);
  assert.deepEqual(selected.map((run) => run.runId), ["first"]);
  assert.equal((await onDisk(state, "second"))?.status, "queued");
});

test("a follow-up behind a reply picked in the same pass waits on the chat, not on a slot", async () => {
  const state = await freshState();
  await queue(state, "reply", { agedMs: OVERDUE_MS + 60_000, agent: "lark", thread: "group-1" });
  await queue(state, "follow-up", { agedMs: OVERDUE_MS, agent: "lark", thread: "group-1" });

  const selected = await pick(state, 2);
  assert.deepEqual(selected.map((run) => run.runId), ["reply"]);
  assert.equal((await onDisk(state, "follow-up"))?.status, "queued");
});

test("a follow-up behind a reply already running keeps waiting too", async () => {
  const state = await freshState();
  await queue(state, "follow-up", { agedMs: OVERDUE_MS, agent: "lark", thread: "group-1" });

  const selected = await pick(state, 2, new Set(["thread:group-1"]));
  assert.deepEqual(selected, []);
  assert.equal((await onDisk(state, "follow-up"))?.status, "queued");
});

test("a run that ended while the pass was picking is not marked failed", async () => {
  const state = await freshState();
  await queue(state, "older", { agedMs: OVERDUE_MS + 60_000 });
  await queue(state, "stopped", { agedMs: OVERDUE_MS });
  // The pass lists `stopped` from its file, still queued. A Stop has landed
  // since: the live record is what expiry has to go by.
  const listed = await onDisk(state, "stopped");
  state.runRecords.set("stopped", { ...listed, status: "cancelled" });

  const selected = await pick(state, 1);
  assert.deepEqual(selected.map((run) => run.runId), ["older"]);
  assert.notEqual((await onDisk(state, "stopped"))?.status, "failed");
});
