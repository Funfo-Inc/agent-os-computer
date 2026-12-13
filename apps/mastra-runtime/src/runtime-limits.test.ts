import assert from "node:assert/strict";
import { test } from "node:test";


import {
  cgroupWorkingSetBytes,
  decideAdmission,
  deriveLimits,
  readHeapMemoryUsage,
} from "./runtime-limits";

const GIB = 1024 ** 3;

// ---------------------------------------------------------------------------
// deriveLimits — the boot-time sizing math. The reference box is the
// nf-compute-200 default (2 vCPU / 4 GB): 1 GiB reserve leaves 3 GiB usable.
// ---------------------------------------------------------------------------

test("4 GiB / 2 cpu box derives the documented defaults", () => {
  const l = deriveLimits({ memBytes: 4 * GIB, cpuCount: 2, env: {} });
  assert.equal(l.memGiB, 4);
  assert.equal(l.cpuCount, 2);
  // Reserve is 1.0 base + DuckDB's 512 MiB resident budget = 1.5, so usable is
  // 2.5 GiB — not the 3.0 this box used to claim.
  assert.equal(l.sandboxExecConcurrency, 10); // 2.5 GiB / 0.25
  assert.equal(l.backgroundProcessConcurrency, 5); // 2.5 GiB / 0.5
  assert.equal(l.backgroundRunConcurrency, 8); // min(2.5/0.15, 2*4) -> CPU-bound
  assert.equal(l.backgroundRunConcurrencyAuto, 8);
  assert.equal(l.backgroundRunConcurrencySafe, 8);
  assert.equal(l.backgroundRunPerAgentConcurrency, 4);
  // Inline dispatches: a third of the run cap, and one message's mention width.
  assert.equal(l.dispatchConcurrency, 3); // ceil(8 / 3)
  assert.equal(l.dispatchConcurrencyAuto, 3);
  assert.equal(l.dispatchPerTurnConcurrency, 3);
  assert.equal(l.backgroundRunAnthropicConcurrency, 8);
  assert.equal(l.llmFetchStreamConcurrency, 10);
  assert.equal(l.memAdmitHighPct, 0.8);
  assert.equal(l.heapAdmitHighPct, 0.8);
  assert.equal(l.memAdmitStep, 4);
  assert.equal(l.browserConcurrency, 2); // (2.5 GiB * 0.6) / 0.6
});

test("8 GiB / 4 cpu box roughly doubles the caps", () => {
  const l = deriveLimits({ memBytes: 8 * GIB, cpuCount: 4, env: {} });
  assert.equal(l.sandboxExecConcurrency, 24); // 5.95 GiB / 0.25
  assert.equal(l.backgroundProcessConcurrency, 12);
  assert.equal(l.backgroundRunConcurrency, 16); // min(40, 4*4) -> CPU-bound
  assert.equal(l.browserConcurrency, 5); // (5.95 GiB * 0.6) / 0.6
  assert.equal(l.dispatchConcurrency, 6); // ceil(16 / 3) -> 6, the ceiling
  assert.equal(l.dispatchPerTurnConcurrency, 3); // fixed width on every box
});

test("4-core / 16 GB gets the measured uplift with matching streams and conservative fallback", () => {
  // Use the actual pod byte limit, not 16 GiB: the threshold must work on HQ.
  const l = deriveLimits({ memBytes: 16_384_000_000, cpuCount: 4, env: {} });
  assert.equal(l.backgroundRunConcurrency, 24);
  assert.equal(l.backgroundRunConcurrencyAuto, 24);
  assert.equal(l.backgroundRunConcurrencySafe, 16);
  assert.equal(l.backgroundRunPerAgentConcurrency, 8);
  assert.equal(l.backgroundRunAnthropicConcurrency, 24);
  assert.equal(l.llmFetchStreamConcurrency, 26);
  assert.equal(l.dispatchConcurrency, 6);
  assert.equal(l.sandboxExecConcurrency, 32);
  assert.equal(l.backgroundProcessConcurrency, 25);
  assert.equal(l.browserConcurrency, 6);
});

test("the uplift is limited to the measured CPU/RAM combination", () => {
  for (const [cpuCount, memBytes, expected] of [
    [4, 16_384_000_000 - 1, 16],
    [4, 8_192_000_000, 16],
    [2, 16_384_000_000, 8],
    [3, 16_384_000_000, 12],
    [4, 32 * GIB, 24],
    [8, 16_384_000_000, 32],
  ] as const) {
    assert.equal(deriveLimits({ memBytes, cpuCount, env: {} }).backgroundRunConcurrency, expected);
  }
  // A larger per-run budget remains binding even on the measured tier.
  const heavy = deriveLimits({ memBytes: 16_384_000_000, cpuCount: 4, env: { MASTRA_BACKGROUND_RUN_MEM_GIB: "1" } });
  assert.equal(heavy.backgroundRunConcurrency, 12);
});

test("explicit limits still win without raising the unreadable-memory fallback", () => {
  const l = deriveLimits({ memBytes: 16_384_000_000, cpuCount: 4, env: {
    MASTRA_BACKGROUND_RUN_CONCURRENCY: "32",
    MASTRA_BACKGROUND_RUN_PER_AGENT_CONCURRENCY: "6",
    MASTRA_BACKGROUND_RUN_PROVIDER_CONCURRENCY_ANTHROPIC: "20",
    LLM_FETCH_STREAM_CONCURRENCY: "34",
    MASTRA_BACKGROUND_RUN_HEAP_HIGH_PCT: "0.75",
  } });
  assert.equal(l.backgroundRunConcurrency, 32);
  assert.equal(l.backgroundRunConcurrencySafe, 16);
  assert.equal(l.backgroundRunPerAgentConcurrency, 6);
  assert.equal(l.backgroundRunAnthropicConcurrency, 20);
  assert.equal(l.llmFetchStreamConcurrency, 34);
  assert.equal(l.heapAdmitHighPct, 0.75);
  for (const value of ["NaN", "-0.1", "Infinity"]) {
    assert.throws(() => deriveLimits({ memBytes: 16_384_000_000, cpuCount: 4, env: {
      MASTRA_BACKGROUND_RUN_HEAP_HIGH_PCT: value,
    } }));
  }
});

test("dispatch pool floors at 2, ceilings at 6, and honours its overrides", () => {
  const tiny = deriveLimits({ memBytes: 1 * GIB, cpuCount: 1, env: {} });
  assert.equal(tiny.dispatchConcurrency, 2); // ceil(3 / 3) = 1 -> floor 2
  const huge = deriveLimits({ memBytes: 64 * GIB, cpuCount: 16, env: {} });
  assert.equal(huge.dispatchConcurrency, 6); // ceil(32 / 3) = 11 -> ceiling 6
  const overridden = deriveLimits({
    memBytes: 4 * GIB,
    cpuCount: 2,
    env: { MASTRA_DISPATCH_CONCURRENCY: "5", MASTRA_DISPATCH_PER_TURN_CONCURRENCY: "2" },
  });
  assert.equal(overridden.dispatchConcurrency, 5);
  assert.equal(overridden.dispatchConcurrencyAuto, 3); // the fail-safe ceiling stays derived
  assert.equal(overridden.dispatchPerTurnConcurrency, 2);
  assert.throws(() => deriveLimits({
    memBytes: 4 * GIB,
    cpuCount: 2,
    env: { MASTRA_DISPATCH_CONCURRENCY: "1" },
  }), /Invalid MASTRA_DISPATCH_CONCURRENCY/);
});

test("tiny box clamps every cap to the floor of 2", () => {
  const l = deriveLimits({ memBytes: 1 * GIB, cpuCount: 1, env: {} });
  assert.equal(l.sandboxExecConcurrency, 2);
  assert.equal(l.backgroundProcessConcurrency, 2);
  // Runs floor at 3 rather than 2: even a 1 GiB box can hold three ~11 MB
  // agent turns, and the CPU term (1 vcpu * 4) is what bounds it.
  assert.equal(l.backgroundRunConcurrency, 3);
  // Browsers floor at 1, not 2: a box this small can host one Chromium at most,
  // and the toolset is unusable at zero.
  assert.equal(l.browserConcurrency, 1);
});

test("browser cap ceilings at 6 however big the box is", () => {
  // Unlike the other caps this one does NOT scale to MAX_CAP — past six live
  // Chromiums the browsers crowd out everything else sharing the cgroup.
  const l = deriveLimits({ memBytes: 64 * GIB, cpuCount: 16, env: {} });
  assert.equal(l.browserConcurrency, 6);
});

test("browser cap honours its env overrides", () => {
  const capped = deriveLimits({
    memBytes: 8 * GIB,
    cpuCount: 4,
    env: { MASTRA_BROWSER_CONCURRENCY: "1" },
  });
  assert.equal(capped.browserConcurrency, 1);
  // Per-browser budget is tunable too, for a tenant whose pages run lighter.
  const lighter = deriveLimits({
    memBytes: 8 * GIB,
    cpuCount: 4,
    env: { MASTRA_BROWSER_MEM_GIB: "0.3" },
  });
  assert.equal(lighter.browserConcurrency, 6); // (7 * 0.5) / 0.3 = 11 -> ceiling
});

test("huge box clamps at MAX_CAP 32", () => {
  const l = deriveLimits({ memBytes: 64 * GIB, cpuCount: 16, env: {} });
  assert.equal(l.sandboxExecConcurrency, 32);
  assert.equal(l.backgroundRunConcurrency, 32);
});

test("env overrides win over derivation", () => {
  const l = deriveLimits({
    memBytes: 4 * GIB,
    cpuCount: 2,
    env: {
      MASTRA_SANDBOX_EXEC_CONCURRENCY: "5",
      MASTRA_SANDBOX_BG_PROCESS_CONCURRENCY: "3",
      MASTRA_BACKGROUND_RUN_MEM_HIGH_PCT: "0.9",
    },
  });
  assert.equal(l.sandboxExecConcurrency, 5);
  assert.equal(l.backgroundProcessConcurrency, 3);
  assert.equal(l.memAdmitHighPct, 0.9);
});

test("a raised run-cap override does NOT move the fail-safe auto value", () => {
  const l = deriveLimits({
    memBytes: 4 * GIB,
    cpuCount: 2,
    env: { MASTRA_BACKGROUND_RUN_CONCURRENCY: "64" },
  });
  assert.equal(l.backgroundRunConcurrency, 64);
  assert.equal(l.backgroundRunConcurrencyAuto, 8); // the memory-safe ceiling stays derived
});

test("per-process memory budget tunable resizes the background-process cap", () => {
  const l = deriveLimits({
    memBytes: 4 * GIB,
    cpuCount: 2,
    env: { MASTRA_SANDBOX_BG_PROCESS_MEM_GIB: "1.0" },
  });
  assert.equal(l.backgroundProcessConcurrency, 3); // 2.5 GiB / 1.0, rounded
});

test("invalid env values throw instead of silently deriving", () => {
  assert.throws(() =>
    deriveLimits({ memBytes: 4 * GIB, cpuCount: 2, env: { MASTRA_SANDBOX_EXEC_CONCURRENCY: "0" } }),
  );
  assert.throws(() =>
    deriveLimits({ memBytes: 4 * GIB, cpuCount: 2, env: { MASTRA_RUNTIME_MEM_RESERVE_GIB: "-1" } }),
  );
});

// ---------------------------------------------------------------------------
// decideAdmission — the memory-aware gate under the run-count cap. The
// branches below each encode a production lesson (see background-runs.ts).
// ---------------------------------------------------------------------------

const BOX = { limitBytes: 4 * GIB, highPct: 0.8, step: 4, countCap: 6, safeCap: 6 };

test("count cap exhausted → zero capacity regardless of memory", () => {
  const d = decideAdmission({ ...BOX, activeCount: 6, currentBytes: 1 * GIB });
  assert.equal(d.capacity, 0);
});

test("gate disabled (highPct >= 1) → plain count-cap headroom", () => {
  const d = decideAdmission({ ...BOX, highPct: 1, activeCount: 2, currentBytes: 3.9 * GIB });
  assert.deepEqual(d, { capacity: 4, utilPct: null, throttled: false });
});

test("memory unreadable with default cap → no-op fallback", () => {
  const d = decideAdmission({ ...BOX, activeCount: 2, currentBytes: null });
  assert.deepEqual(d, { capacity: 4, utilPct: null, throttled: false });
});

test("memory unreadable with a RAISED override → fail-safe clamps to the auto cap", () => {
  // The bg=64-unprotected OOM lesson: never trust a high count cap blind.
  const d = decideAdmission({ ...BOX, countCap: 64, safeCap: 6, activeCount: 2, currentBytes: null });
  assert.equal(d.capacity, 4); // min(64, 6) - 2
  assert.equal(d.throttled, true);
});

test("under the watermark → admit only a ramp step per tick", () => {
  const d = decideAdmission({ ...BOX, countCap: 12, activeCount: 1, currentBytes: 1 * GIB });
  assert.equal(d.capacity, 4); // step, not the full 11 headroom
  assert.equal(d.throttled, false);
});

test("over the watermark with runs in flight → hold the line", () => {
  const d = decideAdmission({ ...BOX, activeCount: 2, currentBytes: 3.5 * GIB });
  assert.deepEqual(d, { capacity: 0, utilPct: 88, throttled: true });
});

test("over the watermark with NOTHING running → forward progress admits one", () => {
  // A high baseline must not deadlock the queue.
  const d = decideAdmission({ ...BOX, activeCount: 0, currentBytes: 3.5 * GIB });
  assert.equal(d.capacity, 1);
  assert.equal(d.throttled, true);
});

const LARGE_BOX = {
  limitBytes: 16_384_000_000, highPct: 0.8, step: 4, countCap: 24, safeCap: 16,
  currentBytes: 4 * GIB,
};
const heapAt = (fraction: number) => ({
  usage: { currentBytes: fraction * 4 * GIB, limitBytes: 4 * GIB }, highPct: 0.8,
});

test("heap pressure holds new background runs even with plenty of total RAM", () => {
  const d = decideAdmission({ ...LARGE_BOX, activeCount: 8, heap: heapAt(0.8) });
  assert.equal(d.capacity, 0);
  assert.equal(d.throttled, true);
  assert.equal(d.heapUtilPct, 80);
  assert.ok(d.utilPct! < 30);
  assert.equal(decideAdmission({ ...LARGE_BOX, activeCount: 0, heap: heapAt(0.9) }).capacity, 1);
});

test("memory recovery ramps to 24 without crossing the count cap", () => {
  const heap = heapAt(0.5);
  let activeCount = 0;
  for (let tick = 0; tick < 6; tick++) {
    const d = decideAdmission({ ...LARGE_BOX, activeCount, heap });
    assert.equal(d.capacity, 4);
    activeCount += d.capacity;
  }
  assert.equal(activeCount, 24);
  assert.equal(decideAdmission({ ...LARGE_BOX, activeCount, heap }).capacity, 0);
  assert.equal(decideAdmission({ ...LARGE_BOX, activeCount: 23, heap }).capacity, 1);
});

test("either memory signal can hold admission independently of the other", () => {
  assert.equal(decideAdmission({ ...LARGE_BOX, highPct: 1, activeCount: 8, heap: heapAt(0.9) }).capacity, 0);
  assert.equal(decideAdmission({ ...LARGE_BOX, activeCount: 8, currentBytes: null, heap: heapAt(0.9) }).capacity, 0);
  for (const heap of [heapAt(0.2), { ...heapAt(0.9), highPct: 1 }, { usage: null, highPct: 0.8 }]) {
    assert.equal(decideAdmission({ ...LARGE_BOX, activeCount: 8, currentBytes: 15 * GIB, heap }).capacity, 0);
  }
  const off = decideAdmission({ ...LARGE_BOX, activeCount: 8, highPct: 1, heap: { ...heapAt(0.9), highPct: 1 } });
  assert.equal(off.capacity, 16);
  assert.equal(off.throttled, false);
});

test("missing or invalid memory samples hold the total at 16 and keep the ramp", () => {
  for (const readings of [
    { currentBytes: null, heap: heapAt(0.5) },
    { currentBytes: 4 * GIB, heap: { usage: null, highPct: 0.8 } },
    { currentBytes: 4 * GIB, heap: { usage: { currentBytes: NaN, limitBytes: 4 * GIB }, highPct: 0.8 } },
    { currentBytes: 4 * GIB, heap: { usage: { currentBytes: GIB, limitBytes: 0 }, highPct: 0.8 } },
  ]) {
    for (const activeCount of [0, 15, 16, 20]) {
      const d = decideAdmission({ ...LARGE_BOX, ...readings, activeCount });
      assert.equal(d.capacity, Math.min(4, Math.max(0, 16 - activeCount)));
      assert.equal(d.throttled, true);
    }
  }
});

test("the live heap sampler supplies the process's actual V8 budget", () => {
  const usage = readHeapMemoryUsage();
  assert.ok(usage);
  assert.ok(usage.currentBytes > 0);
  assert.ok(usage.limitBytes > usage.currentBytes);
});

// ---------------------------------------------------------------------------
// observabilityDuckDbMemoryMiB — the analytical store's share of the box.
//
// This replaced a flat 512 MiB that was measured on the 4 GB pod of the
// 2026-08-02/03 OOM. When that computer was resized to 8 GB the constant did not
// follow, and on 2026-08-14 a Traces query died with
// "495.9 MiB/512.0 MiB used" while ~5 GB of the box sat unused. The floor is
// what keeps that fix intact on small boxes; the ceiling is what keeps a big
// box from handing DuckDB enough rope to compete with agent turns.
// ---------------------------------------------------------------------------

test("the 4 GiB reference box keeps the historical 512 MiB budget", () => {
  // 3 GiB usable * 0.15 = 460 MiB, below the floor — so nothing regresses.
  const l = deriveLimits({ memBytes: 4 * GIB, cpuCount: 2, env: {} });
  assert.equal(l.observabilityDuckDbMemoryMiB, 512);
});

test("an 8 GiB box gets roughly a GiB — the resize regression", () => {
  const l = deriveLimits({ memBytes: 8 * GIB, cpuCount: 4, env: {} });
  // 7 GiB usable * 0.15 = 1075 MiB, rounded to 16 MiB granularity.
  assert.equal(l.observabilityDuckDbMemoryMiB, 1072);
  // The query that failed needed 512 MiB + 16 MiB; this must clear it.
  assert.ok(l.observabilityDuckDbMemoryMiB > 528);
});

test("a small box never drops below the floor", () => {
  for (const gib of [1, 2, 3, 4]) {
    const l = deriveLimits({ memBytes: gib * GIB, cpuCount: 1, env: {} });
    assert.equal(
      l.observabilityDuckDbMemoryMiB,
      512,
      `${gib} GiB box should hold the floor`,
    );
  }
});

test("a very large box is ceilinged so DuckDB can't crowd out agent turns", () => {
  const l = deriveLimits({ memBytes: 64 * GIB, cpuCount: 16, env: {} });
  assert.equal(l.observabilityDuckDbMemoryMiB, 2048);
});

test("the budget is monotonic in box size", () => {
  let previous = 0;
  for (const gib of [1, 2, 4, 8, 16, 32, 64]) {
    const l = deriveLimits({ memBytes: gib * GIB, cpuCount: 4, env: {} });
    assert.ok(
      l.observabilityDuckDbMemoryMiB >= previous,
      `${gib} GiB gave ${l.observabilityDuckDbMemoryMiB} after ${previous}`,
    );
    previous = l.observabilityDuckDbMemoryMiB;
  }
});

test("an operator can override the budget and the share", () => {
  const pinned = deriveLimits({
    memBytes: 8 * GIB,
    cpuCount: 4,
    env: { MASTRA_OBSERVABILITY_DUCKDB_MEMORY_MIB: "256" },
  });
  assert.equal(pinned.observabilityDuckDbMemoryMiB, 256);

  const shared = deriveLimits({
    memBytes: 8 * GIB,
    cpuCount: 4,
    env: { MASTRA_OBSERVABILITY_DUCKDB_MEM_SHARE: "0.30" },
  });
  assert.equal(shared.observabilityDuckDbMemoryMiB, 2048); // 7 GiB * 0.30, ceilinged
});

// ---------------------------------------------------------------------------
// observabilityDuckDbTempGiB — the spill budget behind the memory cap. Fixed,
// not derived from free disk: DuckDB's own default re-derives it from whatever
// the volume happens to have free at open, which handed one computer a different
// budget every boot (2026-08-18 traces-page 500).
// ---------------------------------------------------------------------------

test("the spill budget is a fixed 4 GiB regardless of box size", () => {
  for (const gib of [1, 4, 8, 64]) {
    const l = deriveLimits({ memBytes: gib * GIB, cpuCount: 2, env: {} });
    assert.equal(l.observabilityDuckDbTempGiB, 4, `${gib} GiB box`);
  }
});

test("an operator can override the spill budget", () => {
  const l = deriveLimits({
    memBytes: 4 * GIB,
    cpuCount: 2,
    env: { MASTRA_OBSERVABILITY_DUCKDB_TEMP_GIB: "8" },
  });
  assert.equal(l.observabilityDuckDbTempGiB, 8);
});

// ---------------------------------------------------------------------------
// cgroupWorkingSetBytes — what the memory admission gates measure. The numbers
// are the Mac edition's 4 GiB agent computer on 2026-12-06, when one agent's
// reply held another's back for 25.6 s at a raw reading of 84%.
// ---------------------------------------------------------------------------

const MAC_USAGE = 3_616_083_968;
const MAC_MEMORY_STAT = [
  "anon 1343090688",
  "file 2151911424",
  "kernel 120614912",
  "shmem 172429312",
  "file_mapped 81920000",
  "active_file 1071181824",
  "inactive_file 923054080",
  "slab_reclaimable 76892016",
].join("\n");

test("the working set leaves out the inactive file cache", () => {
  const ws = cgroupWorkingSetBytes(MAC_USAGE, MAC_MEMORY_STAT, "inactive_file");
  assert.equal(ws, MAC_USAGE - 923_054_080);
  // 84% raw is 63% working set: under the 80% watermark, so the second reply starts.
  assert.equal(Math.round((MAC_USAGE / (4 * GIB)) * 100), 84);
  assert.equal(Math.round((ws / (4 * GIB)) * 100), 63);
  const admission = decideAdmission({
    countCap: 16,
    activeCount: 1,
    currentBytes: ws,
    limitBytes: 4 * GIB,
    highPct: 0.8,
    step: 4,
    safeCap: 16,
  });
  assert.equal(admission.throttled, false);
  assert.ok(admission.capacity > 0);
});

test("the key must match a whole name, so active_file never stands in", () => {
  const stat = "active_file 1071181824\ninactive_file_extra 5\n";
  assert.equal(cgroupWorkingSetBytes(MAC_USAGE, stat, "inactive_file"), MAC_USAGE);
});

test("cgroup v1 subtracts the hierarchical total_inactive_file", () => {
  const stat = "inactive_file 100\ntotal_inactive_file 1000\n";
  assert.equal(cgroupWorkingSetBytes(5000, stat, "total_inactive_file"), 4000);
});

test("an unreadable or impossible memory.stat keeps raw usage", () => {
  assert.equal(cgroupWorkingSetBytes(5000, null, "inactive_file"), 5000);
  assert.equal(cgroupWorkingSetBytes(5000, "", "inactive_file"), 5000);
  assert.equal(cgroupWorkingSetBytes(5000, "inactive_file nope", "inactive_file"), 5000);
  assert.equal(cgroupWorkingSetBytes(5000, "inactive_file 0", "inactive_file"), 5000);
  // More inactive cache than usage is a misread; the careful answer is the full reading.
  assert.equal(cgroupWorkingSetBytes(5000, "inactive_file 5000", "inactive_file"), 5000);
  assert.equal(cgroupWorkingSetBytes(5000, "inactive_file 9000", "inactive_file"), 5000);
});
