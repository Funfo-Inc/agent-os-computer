import assert from "node:assert/strict";
import { test } from "node:test";

import {
  configureDispatchPool,
  DispatchPool,
  dispatchPool,
  DispatchQueueTimeoutError,
  type DispatchDepth,
  type DispatchQueuedInfo,
  type DispatchSlot,
} from "./dispatch-pool";

const GIB = 1024 ** 3;

/** Resolves on the next macrotask, so queued promise settlements have landed. */
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** An acquire whose settlement is observable without awaiting it. */
function tracked(
  pool: DispatchPool,
  turnKey: string,
  signal?: AbortSignal,
  depth: DispatchDepth = 1,
): {
  queued: DispatchQueuedInfo[];
  slot: () => DispatchSlot | null;
  error: () => Error | null;
  promise: Promise<DispatchSlot>;
} {
  const queued: DispatchQueuedInfo[] = [];
  let slot: DispatchSlot | null = null;
  let error: Error | null = null;
  const promise = pool.acquire({ turnKey, depth, signal, onQueued: (info) => queued.push(info) });
  promise.then(
    (granted) => {
      slot = granted;
    },
    (failure: Error) => {
      error = failure;
    },
  );
  return { queued, slot: () => slot, error: () => error, promise };
}

test("the pool admits up to its first-level cap at once and the rest wait FIFO", async () => {
  const pool = new DispatchPool({ concurrency: 3, perTurnConcurrency: 3, maxWaitMs: Infinity });
  const a = tracked(pool, "t1");
  const b = tracked(pool, "t2");
  const c = tracked(pool, "t3");
  const d = tracked(pool, "t4");
  await tick();
  assert.ok(a.slot() && b.slot(), "the first two start at once");
  assert.equal(c.slot(), null);
  assert.equal(d.slot(), null);
  assert.deepEqual(a.queued, [], "an immediate start is never announced as queued");
  assert.deepEqual(c.queued, [{ position: 1, reason: "slots" }]);
  assert.deepEqual(d.queued, [{ position: 2, reason: "slots" }]);
  assert.deepEqual(pool.stats(), { active: 2, queued: 2 });

  a.slot()!.release();
  await tick();
  assert.ok(c.slot(), "the head of the line takes the freed slot");
  assert.equal(d.slot(), null, "the next waiter still waits");
  assert.deepEqual(pool.stats(), { active: 2, queued: 1 });

  // Releasing twice is harmless: the slot is counted down once.
  a.slot()!.release();
  await tick();
  assert.equal(d.slot(), null);
  assert.deepEqual(pool.stats(), { active: 2, queued: 1 });

  b.slot()!.release();
  await tick();
  assert.ok(d.slot());
  assert.deepEqual(pool.stats(), { active: 2, queued: 0 });
});

test("a turn at its width is skipped so other turns go past it, and admitted once it frees", async () => {
  const pool = new DispatchPool({ concurrency: 3, perTurnConcurrency: 1, maxWaitMs: Infinity });
  const a = tracked(pool, "t1");
  const b = tracked(pool, "t1");
  await tick();
  assert.ok(a.slot());
  assert.equal(b.slot(), null);
  assert.deepEqual(b.queued, [{ position: 1, reason: "turn" }]);

  // A different turn is admitted straight away, past the waiting t1.
  const c = tracked(pool, "t2");
  await tick();
  assert.ok(c.slot(), "the width of one turn never blocks another");
  assert.deepEqual(c.queued, []);
  assert.deepEqual(pool.stats(), { active: 2, queued: 1 });

  // Releasing t2 changes nothing for t1 (still at width); releasing t1 does.
  c.slot()!.release();
  await tick();
  assert.equal(b.slot(), null);
  a.slot()!.release();
  await tick();
  assert.ok(b.slot());
});

test("an aborted waiter leaves the line and never takes a slot", async () => {
  const pool = new DispatchPool({ concurrency: 2, perTurnConcurrency: 3, maxWaitMs: Infinity });
  const a = tracked(pool, "t1");
  const stop = new AbortController();
  const b = tracked(pool, "t2", stop.signal);
  const c = tracked(pool, "t3");
  await tick();
  assert.deepEqual(pool.stats(), { active: 1, queued: 2 });

  stop.abort();
  await tick();
  assert.equal(b.error()?.name, "AbortError");
  assert.deepEqual(pool.stats(), { active: 1, queued: 1 });

  a.slot()!.release();
  await tick();
  assert.ok(c.slot(), "the line closed up behind the aborted waiter");
  assert.equal(b.slot(), null);

  // Already aborted on arrival: rejected without touching the queue.
  const dead = new AbortController();
  dead.abort();
  await assert.rejects(pool.acquire({ turnKey: "t4", depth: 1, signal: dead.signal }), { name: "AbortError" });
  assert.deepEqual(pool.stats(), { active: 1, queued: 0 });
});

test("a waiter gives up after maxWaitMs with a timeout error", async () => {
  const pool = new DispatchPool({ concurrency: 2, perTurnConcurrency: 3, maxWaitMs: 15 });
  const a = tracked(pool, "t1");
  await tick();
  await assert.rejects(pool.acquire({ turnKey: "t2", depth: 1 }), (error: Error) => {
    assert.ok(error instanceof DispatchQueueTimeoutError);
    assert.ok(error.waitedMs >= 10);
    return true;
  });
  assert.deepEqual(pool.stats(), { active: 1, queued: 0 });
  a.slot()!.release();
});

test("over the memory watermark the pool holds while work is in flight, admits one when idle, and re-checks", async () => {
  let currentBytes = 1 * GIB;
  const pool = new DispatchPool({
    concurrency: 4,
    perTurnConcurrency: 3,
    maxWaitMs: Infinity,
    pollMs: 5,
    memory: { readCurrentBytes: () => currentBytes, limitBytes: 4 * GIB, highPct: 0.8 },
  });

  // Healthy: admitted at once.
  const a = tracked(pool, "t1");
  await tick();
  assert.ok(a.slot());

  // Hot box with a dispatch running: the next one waits on memory.
  currentBytes = 3.5 * GIB;
  const b = tracked(pool, "t2");
  await tick();
  assert.equal(b.slot(), null);
  assert.deepEqual(b.queued, [{ position: 1, reason: "memory" }]);

  // Memory drains: the poll re-admits without any release happening.
  currentBytes = 1 * GIB;
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.ok(b.slot(), "re-admitted by the memory poll");

  // Hot again with nothing in flight: forward progress admits exactly one.
  a.slot()!.release();
  b.slot()!.release();
  currentBytes = 3.5 * GIB;
  const c = tracked(pool, "t3");
  const d = tracked(pool, "t4");
  await tick();
  assert.ok(c.slot(), "a lone dispatch is always admitted");
  assert.equal(d.slot(), null);
  assert.deepEqual(d.queued, [{ position: 1, reason: "memory" }]);
  c.slot()!.release();
  await tick();
  assert.ok(d.slot(), "and the next one goes once the box is idle again");
  d.slot()!.release();
});

test("an unreadable cgroup falls back to the auto cap rather than a raised override", async () => {
  const pool = new DispatchPool({
    concurrency: 5,
    concurrencyAuto: 2,
    perTurnConcurrency: 3,
    maxWaitMs: Infinity,
    memory: { readCurrentBytes: () => null, limitBytes: 4 * GIB, highPct: 0.8 },
  });
  const a = tracked(pool, "t1");
  const b = tracked(pool, "t2", undefined, 2);
  const c = tracked(pool, "t3");
  await tick();
  assert.ok(a.slot() && b.slot());
  assert.equal(c.slot(), null, "the third waits at the memory-safe ceiling");
  a.slot()!.release();
  b.slot()!.release();
  await tick();
  c.slot()!.release();
});

test("the process-wide pool is sized from the box and can be swapped for tests", () => {
  const boxSized = dispatchPool();
  assert.ok(boxSized instanceof DispatchPool);
  const swapped = configureDispatchPool({ concurrency: 2, perTurnConcurrency: 1 });
  assert.equal(dispatchPool(), swapped);
  const restored = configureDispatchPool();
  assert.notEqual(restored, swapped);
  assert.equal(dispatchPool(), restored);
});

test("a pool must fit a parent and child inside both its configured and safe caps", () => {
  for (const concurrency of [1, 1.5, Infinity, NaN]) {
    assert.throws(() => new DispatchPool({ concurrency, perTurnConcurrency: 3 }), /integer >= 2/);
  }
  assert.throws(() => new DispatchPool({ concurrency: 3, concurrencyAuto: 1, perTurnConcurrency: 3 }), /concurrencyAuto/);
});

for (const concurrency of [2, 3, 6]) {
  test(`the reserved nested slot stays inside the ${concurrency}-slot cap and survives cancellation`, async () => {
    const pool = new DispatchPool({ concurrency, perTurnConcurrency: 1, maxWaitMs: Infinity });
    const parents = await Promise.all(Array.from({ length: concurrency - 1 }, (_, index) =>
      pool.acquire({ turnKey: `parent-${index}`, depth: 1 }),
    ));
    const nextParent = tracked(pool, "next-parent");
    const child = tracked(pool, "child", undefined, 2);
    const stop = new AbortController();
    const cancelled = tracked(pool, "cancelled-child", stop.signal, 2);
    const nextChild = tracked(pool, "next-child", undefined, 2);
    await tick();
    assert.ok(child.slot(), "a nested child passes first-level work waiting ahead of it");
    assert.equal(nextParent.slot(), null);
    assert.equal(nextChild.slot(), null, "the total cap still applies to nested work");
    assert.deepEqual(pool.stats(), { active: concurrency, queued: 3 });
    stop.abort();
    await assert.rejects(cancelled.promise, { name: "AbortError" });
    child.slot()!.release();
    const nextSlot = await nextChild.promise;
    assert.equal(nextParent.slot(), null, "a freed nested slot cannot be borrowed by first-level work");
    assert.deepEqual(pool.stats(), { active: concurrency, queued: 1 });
    nextSlot.release();
    for (const parent of parents) parent.release();
    (await nextParent.promise).release();
    assert.deepEqual(pool.stats(), { active: 0, queued: 0 });
  });
}

test("memory pressure admits only one nested child at a time past held first-level work", async () => {
  const pool = new DispatchPool({
    concurrency: 4,
    perTurnConcurrency: 3,
    maxWaitMs: Infinity,
    memory: { readCurrentBytes: () => 3.5 * GIB, limitBytes: 4 * GIB, highPct: 0.8 },
  });
  const parent = await pool.acquire({ turnKey: "parent", depth: 1 });
  const stop = new AbortController();
  const nextParent = tracked(pool, "next-parent", stop.signal);
  const child = await pool.acquire({ turnKey: "child", depth: 2 });
  const nextChild = tracked(pool, "next-child", undefined, 2);
  await tick();
  assert.deepEqual(nextParent.queued, [{ position: 1, reason: "memory" }]);
  assert.equal(nextChild.slot(), null, "the forward-progress exception admits only one child");
  child.release();
  const slot = await nextChild.promise;
  assert.equal(nextParent.slot(), null);
  stop.abort();
  await assert.rejects(nextParent.promise, { name: "AbortError" });
  slot.release();
  parent.release();
  assert.deepEqual(pool.stats(), { active: 0, queued: 0 });
});

test("memory recovery admits an older eligible waiter before a newcomer", async () => {
  let currentBytes = 1 * GIB;
  const pool = new DispatchPool({
    concurrency: 3,
    perTurnConcurrency: 3,
    maxWaitMs: Infinity,
    pollMs: 60_000,
    memory: { readCurrentBytes: () => currentBytes, limitBytes: 4 * GIB, highPct: 0.8 },
  });
  const a = tracked(pool, "t1");
  currentBytes = 3.5 * GIB;
  const b = tracked(pool, "t2");
  currentBytes = 1 * GIB;
  const c = tracked(pool, "t3");
  await tick();
  assert.ok(b.slot(), "the newcomer must trigger admission of the earlier waiter first");
  assert.equal(c.slot(), null, "the newcomer queues behind the older eligible waiter");
  a.slot()!.release();
  b.slot()!.release();
  (await c.promise).release();
  assert.deepEqual(pool.stats(), { active: 0, queued: 0 });
});
