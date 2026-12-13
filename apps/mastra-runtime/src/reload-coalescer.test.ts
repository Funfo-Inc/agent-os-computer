import assert from "node:assert/strict";
import { test } from "node:test";

import { coalesceReloads } from "./reload-coalescer";

// A stand-in for reloadAgents: each run "reads" the saved value when it
// starts and resolves when the test releases it, so a test can hold a run in
// flight while more callers arrive.
function harness() {
  const key = {};
  let saved = 0;
  let active = 0;
  let maxActive = 0;
  const started: number[] = [];
  const releases: Array<() => void> = [];
  const callerCounts: number[] = [];
  const reload = coalesceReloads(
    async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      const read = saved;
      started.push(read);
      await new Promise<void>((resolve) => releases.push(resolve));
      active -= 1;
      return read;
    },
    { onStart: (callers) => callerCounts.push(callers) },
  );
  return {
    reload: () => reload(key),
    save: () => (saved += 1),
    started,
    callerCounts,
    maxActive: () => maxActive,
    releaseNext: async () => {
      while (releases.length === 0) await tick();
      releases.shift()!();
      await tick();
    },
  };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("saves made together share one rebuild", async () => {
  const h = harness();
  const calls = Array.from({ length: 20 }, () => {
    h.save();
    return h.reload();
  });
  await h.releaseNext();
  const results = await Promise.all(calls);
  assert.deepEqual(h.started, [20], "one run, and it read all twenty saves");
  assert.deepEqual(h.callerCounts, [20]);
  assert.ok(results.every((value) => value === 20));
});

test("a save made during a rebuild gets one more rebuild after it, never an overlapping one", async () => {
  const h = harness();
  h.save();
  const first = h.reload();
  while (h.started.length === 0) await tick();
  // The first run has already read; these saves need the next one.
  const late = Array.from({ length: 15 }, () => {
    h.save();
    return h.reload();
  });
  await h.releaseNext();
  assert.equal(await first, 1);
  await h.releaseNext();
  const lateResults = await Promise.all(late);
  assert.deepEqual(h.started, [1, 16], "two runs for sixteen saves");
  assert.deepEqual(h.callerCounts, [1, 15]);
  assert.ok(lateResults.every((value) => value === 16), "every late caller saw its own save");
  assert.equal(h.maxActive(), 1, "runs never overlap");
});

test("a failed rebuild rejects only the callers it served, and the next one still runs", async () => {
  const key = {};
  let attempt = 0;
  const reload = coalesceReloads(async () => {
    attempt += 1;
    if (attempt === 1) throw new Error("boom");
    return attempt;
  });
  const failed = [reload(key), reload(key)];
  for (const call of failed) await assert.rejects(call, /boom/);
  assert.equal(await reload(key), 2);
});

test("different keys don't share or wait on each other's rebuilds", async () => {
  const runs: string[] = [];
  const reload = coalesceReloads(async (key: { name: string }) => {
    runs.push(key.name);
    return key.name;
  });
  const a = { name: "a" };
  const b = { name: "b" };
  assert.deepEqual(await Promise.all([reload(a), reload(b), reload(a)]), ["a", "b", "a"]);
  assert.deepEqual(runs.sort(), ["a", "b"]);
});
