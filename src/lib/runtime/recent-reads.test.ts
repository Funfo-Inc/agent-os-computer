import assert from "node:assert/strict";
import { test } from "node:test";

import { createRecentReads } from "./recent-reads";

function counter(value = "service") {
  let calls = 0;
  return {
    load: async () => {
      calls += 1;
      return `${value}#${calls}`;
    },
    get calls() {
      return calls;
    },
  };
}

test("one page load's concurrent display reads cost one provider call", async () => {
  // The regression this guards: Settings → Status fans out to four routes that
  // each read the same cloud host service, so one view cost ~13 calls against
  // the team-wide 1000/hour budget.
  const reads = createRecentReads<string>(() => 1_000);
  const source = counter();
  const results = await Promise.all([
    reads.read("svc", 5_000, source.load),
    reads.read("svc", 5_000, source.load),
    reads.read("svc", 5_000, source.load),
  ]);
  assert.equal(source.calls, 1);
  assert.deepEqual(results, ["service#1", "service#1", "service#1"]);
});

test("a settled read is reused only inside the max age", async () => {
  let now = 1_000;
  const reads = createRecentReads<string>(() => now);
  const source = counter();
  await reads.read("svc", 5_000, source.load);
  now += 4_999;
  assert.equal(await reads.read("svc", 5_000, source.load), "service#1");
  now += 1;
  assert.equal(await reads.read("svc", 5_000, source.load), "service#2");
});

test("a fresh read never reuses, but seeds the entry for display reads", async () => {
  const reads = createRecentReads<string>(() => 1_000);
  const source = counter();
  await reads.read("svc", 5_000, source.load);
  // A decision that acts on the answer (scale, redeploy) must ask the provider.
  assert.equal(await reads.read("svc", 0, source.load), "service#2");
  // …and a display read right after reuses that fresher answer.
  assert.equal(await reads.read("svc", 5_000, source.load), "service#2");
  assert.equal(source.calls, 2);
});

test("a failed read is never served to the next caller", async () => {
  const reads = createRecentReads<string>(() => 1_000);
  let calls = 0;
  const flaky = async () => {
    calls += 1;
    if (calls === 1) throw new Error("API rate limit exceeded for this team.");
    return "ok";
  };
  await assert.rejects(reads.read("svc", 5_000, flaky));
  assert.equal(await reads.read("svc", 5_000, flaky), "ok");
  assert.equal(calls, 2);
});

test("forget drops the entry so a mutation is never answered with the old state", async () => {
  const reads = createRecentReads<string>(() => 1_000);
  const source = counter();
  await reads.read("svc", 5_000, source.load);
  reads.forget("svc");
  assert.equal(await reads.read("svc", 5_000, source.load), "service#2");
});

test("entries are per key", async () => {
  const reads = createRecentReads<string>(() => 1_000);
  const a = counter("a");
  const b = counter("b");
  assert.equal(await reads.read("a", 5_000, a.load), "a#1");
  assert.equal(await reads.read("b", 5_000, b.load), "b#1");
});
