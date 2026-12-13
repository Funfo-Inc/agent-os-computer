import assert from "node:assert/strict";
import { test } from "node:test";

import {
  assessCapacityPressure,
  planConcurrency,
  type CapacityRun,
} from "./capacity";
import { RUNTIME_PLANS, runtimePlanById } from "./plans";

// This module decides whether to tell a paying workspace its runtime is too
// small. A false positive is a request for money on false evidence, so the
// tests below are mostly about the cases where it must stay QUIET.

const SMALL = runtimePlanById("nf-compute-200")!; // 2 vCPU / 4 GB — cap 8 runs
const T0 = Date.parse("2026-08-05T00:00:00.000Z");
const at = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();
const MIN = 60_000;

/** A run that waited `waitedMs`, then ran for `ranMs`. */
function run(enqueuedAtMs: number, waitedMs: number, ranMs: number): CapacityRun {
  return {
    createdAt: at(enqueuedAtMs),
    startedAt: at(enqueuedAtMs + waitedMs),
    completedAt: at(enqueuedAtMs + waitedMs + ranMs),
  };
}

/** `count` runs already executing across the whole window. */
function occupying(count: number): CapacityRun[] {
  return Array.from({ length: count }, (_, i) => ({
    createdAt: at(-10 * MIN),
    startedAt: at(-10 * MIN + i),
    completedAt: at(30 * MIN),
  }));
}

test("plan concurrency mirrors what the runtime derives at boot", () => {
  // Pinned because the formula lives in apps/mastra-runtime (a separate npm
  // project we cannot import from). If the runtime's coefficients change, this
  // fails and names the new numbers rather than letting the UI quote stale caps.
  //
  // These moved on 2026-08-23 after the caps were measured against a real box
  // (see docs/runtime-scaling.md): commands DOWN because the reserve now
  // charges for DuckDB's resident buffer and for GB-vs-GiB, runs UP because
  // the per-run budget was measured at ~11 MB rather than the assumed 512 MB.
  const table = RUNTIME_PLANS.map((p) => [p.id, planConcurrency(p)] as const);
  assert.deepEqual(Object.fromEntries(table), {
    "nf-compute-100-2": { runs: 3, commands: 2, backgroundProcesses: 2, browsers: 1 },
    "nf-compute-200": { runs: 8, commands: 9, backgroundProcesses: 5, browsers: 2 },
    "nf-compute-200-8": { runs: 8, commands: 23, backgroundProcesses: 11, browsers: 5 },
    "nf-compute-400": { runs: 16, commands: 23, backgroundProcesses: 11, browsers: 5 },
    "nf-compute-400-16": { runs: 24, commands: 32, backgroundProcesses: 25, browsers: 6 },
  });
});

test("a cold start is not a capacity problem", () => {
  // Scale-to-zero: the box was asleep, so runs waited minutes with NOTHING else
  // running. Warning here would bill someone for a sleeping runtime.
  const runs = [run(0, 9 * MIN, MIN), run(20 * MIN, 7 * MIN, MIN), run(40 * MIN, 8 * MIN, MIN)];
  assert.equal(assessCapacityPressure({ runs, plan: SMALL, now: T0 + 60 * MIN }), null);
});

test("slow runs are not queued runs", () => {
  // Started immediately, then ran for half an hour each — a slow model, not a
  // small box. No plan change fixes this.
  const runs = [run(0, 500, 30 * MIN), run(0, 500, 30 * MIN), run(0, 500, 30 * MIN)];
  assert.equal(assessCapacityPressure({ runs, plan: SMALL, now: T0 + 60 * MIN }), null);
});

test("reports runs that waited while the agent computer was at its cap", () => {
  const runs = [
    ...occupying(8), // the 2 vCPU / 4 GB cap
    run(0, 5 * MIN, MIN),
    run(MIN, 6 * MIN, MIN),
    run(2 * MIN, 4 * MIN, MIN),
  ];
  const pressure = assessCapacityPressure({ runs, plan: SMALL, now: T0 + 60 * MIN });
  assert.ok(pressure);
  assert.equal(pressure.delayedRuns, 3);
  assert.equal(pressure.longestWaitSeconds, 360);
  assert.equal(pressure.runCap, 8);
});

test("one bad afternoon stays quiet", () => {
  const runs = [...occupying(8), run(0, 5 * MIN, MIN), run(MIN, 5 * MIN, MIN)];
  assert.equal(assessCapacityPressure({ runs, plan: SMALL, now: T0 + 60 * MIN }), null);
});

test("brief waits are scheduling jitter, not saturation", () => {
  const runs = [
    ...occupying(8),
    run(0, 20_000, MIN),
    run(MIN, 30_000, MIN),
    run(2 * MIN, 15_000, MIN),
  ];
  assert.equal(assessCapacityPressure({ runs, plan: SMALL, now: T0 + 60 * MIN }), null);
});

test("a single orphaned row cannot manufacture saturation", () => {
  // Rows that never reach a terminal status exist (the runtime has
  // `recoverOrphanedRuns` for exactly this). Unbounded, such a row would read as
  // "running" for the rest of the window and make every later wait look capped.
  const orphans: CapacityRun[] = Array.from({ length: 6 }, () => ({
    createdAt: at(-10 * MIN),
    startedAt: at(-10 * MIN),
    completedAt: null,
  }));
  const runs = [
    ...orphans,
    run(5 * 60 * MIN, 5 * MIN, MIN),
    run(6 * 60 * MIN, 5 * MIN, MIN),
    run(7 * 60 * MIN, 5 * MIN, MIN),
  ];
  // Hours later the orphans are assumed finished, so nothing was holding a slot.
  assert.equal(assessCapacityPressure({ runs, plan: SMALL, now: T0 + 10 * 60 * MIN }), null);
});

test("recommends the cheapest plan that actually raises the cap", () => {
  const runs = [
    ...occupying(8),
    run(0, 5 * MIN, MIN),
    run(MIN, 5 * MIN, MIN),
    run(2 * MIN, 5 * MIN, MIN),
  ];
  const pressure = assessCapacityPressure({ runs, plan: SMALL, now: T0 + 60 * MIN });
  // Since the run budget was measured (2026-08-23), the cap is bound by
  // `vcpu × 4` on these smaller plans: the
  // 2 vCPU / 8 GB plan sits at the same cap 8 as the 2 vCPU / 4 GB one. The
  // cheapest plan that genuinely helps is the one with more vCPU, and this
  // test exists to make sure we recommend that instead of selling RAM that
  // would change nothing.
  assert.equal(pressure?.recommendedPlan?.id, "nf-compute-400");
  assert.equal(pressure?.recommendedRunCap, 16);
});

test("4-core / 8 GB saturation recommends the measured 16 GB tier", () => {
  const runs = [
    ...occupying(16),
    run(0, 5 * MIN, MIN),
    run(MIN, 5 * MIN, MIN),
    run(2 * MIN, 5 * MIN, MIN),
  ];
  const pressure = assessCapacityPressure({ runs, plan: runtimePlanById("nf-compute-400")!, now: T0 + 60 * MIN });
  assert.equal(pressure?.runCap, 16);
  assert.equal(pressure?.recommendedPlan?.id, "nf-compute-400-16");
  assert.equal(pressure?.recommendedRunCap, 24);
});

test("the 16 GB tier reports saturation only at 24 and has no larger recommendation", () => {
  const plan = runtimePlanById("nf-compute-400-16")!;
  const delayed = [run(0, 5 * MIN, MIN), run(MIN, 5 * MIN, MIN), run(2 * MIN, 5 * MIN, MIN)];
  assert.equal(assessCapacityPressure({ runs: [...occupying(16), ...delayed], plan, now: T0 + 60 * MIN }), null);
  const pressure = assessCapacityPressure({ runs: [...occupying(24), ...delayed], plan, now: T0 + 60 * MIN });
  assert.equal(pressure?.runCap, 24);
  assert.equal(pressure?.recommendedPlan, null);
  assert.equal(pressure?.recommendedRunCap, null);
});

test("says nothing about a plan outside the ladder", () => {
  // A feature tier or an out-of-band plan: we don't know its size, so we don't
  // get to have an opinion about it.
  const runs = [...occupying(6), run(0, 5 * MIN, MIN), run(MIN, 5 * MIN, MIN), run(2 * MIN, 5 * MIN, MIN)];
  assert.equal(assessCapacityPressure({ runs, plan: null, now: T0 + 60 * MIN }), null);
});
