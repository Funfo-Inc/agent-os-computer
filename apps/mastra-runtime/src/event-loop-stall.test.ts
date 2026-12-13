import assert from "node:assert/strict";
import { test } from "node:test";

import { measureStall, parseThrottledMicros, shouldReport, startEventLoopStallLog, type Stall } from "./event-loop-stall.js";

const MB = 1024 * 1024;
const HOUR = 60 * 60 * 1000;

test("a timer on time is no stall; one late by two seconds or more says how long and where the time went", () => {
  const before = { at: 1_000, cpuMicros: 5_000_000, throttledMicros: 10_000 };
  // Fired 0.6 s after the last tick: 0.1 s late, the loop kept turning.
  assert.equal(measureStall(before, { at: 1_600, cpuMicros: 5_100_000, throttledMicros: 10_000 }, 900 * MB), null);
  // Fired 9.5 s after the last tick: 9 s late. The process used 0.4 s of CPU
  // and the container was held back 7 s by its CPU limit.
  assert.deepEqual(measureStall(before, { at: 10_500, cpuMicros: 5_400_000, throttledMicros: 7_010_000 }, 900 * MB), {
    stalledMs: 9_000,
    ownCpuMs: 400,
    throttledMs: 7_000,
    rssMb: 900,
  });
});

test("without the container's CPU accounting the stall is still measured, with throttling unknown", () => {
  const stall = measureStall(
    { at: 0, cpuMicros: 0, throttledMicros: null },
    { at: 3_000, cpuMicros: 2_400_000, throttledMicros: null },
    100 * MB,
  );
  assert.equal(stall?.throttledMs, null);
  assert.equal(stall?.ownCpuMs, 2_400);
});

test("throttling is read from a cgroup v2 cpu.stat, and nothing else is taken for it", () => {
  const stat = "usage_usec 123\nuser_usec 100\nsystem_usec 23\nnr_periods 9\nnr_throttled 2\nthrottled_usec 4567\n";
  assert.equal(parseThrottledMicros(stat), 4567);
  assert.equal(parseThrottledMicros("usage_usec 123\nnr_throttled 2\n"), null);
  assert.equal(parseThrottledMicros(null), null);
});

test("Sentry hears of a stall long enough to fail a readiness check, at most once an hour", () => {
  const stall = (stalledMs: number): Stall => ({ stalledMs, ownCpuMs: 0, throttledMs: 0, rssMb: 0 });
  // Too short to fail the 3 s check: logged only.
  assert.equal(shouldReport(stall(2_500), null, 0), false);
  assert.equal(shouldReport(stall(3_000), null, 0), true);
  // Reported 59 minutes ago: not again yet. An hour later: again.
  assert.equal(shouldReport(stall(30_000), 0, HOUR - 60_000), false);
  assert.equal(shouldReport(stall(30_000), 0, HOUR), true);
});

test("a loop held for longer than the threshold is logged once, as it lets go, and reported when it is long", async () => {
  const lines: string[] = [];
  const reports: Stall[] = [];
  const stop = startEventLoopStallLog({ log: (line) => lines.push(line), report: (stall) => reports.push(stall) });
  try {
    await new Promise((resolve) => setTimeout(resolve, 600));
    // Hold the loop for 3.6 s by waiting, not spinning: a spin would take a
    // core from the rest of the suite, whose timing-sensitive tests then fail.
    // The timer last fired up to 0.5 s before the hold, so it shows as 3.1 to
    // 3.6 s late: over the 3 s report threshold either way.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3_600);
    await new Promise((resolve) => setTimeout(resolve, 700));
  } finally {
    stop();
  }
  assert.equal(lines.length, 1);
  const logged = JSON.parse(lines[0]!) as { level: string; msg: string } & Stall;
  assert.equal(logged.level, "warn");
  assert.equal(logged.msg, "event loop stalled");
  assert.ok(logged.stalledMs >= 3_000, `stalledMs ${logged.stalledMs}`);
  // The loop waited instead of working: the "outside the process" case, with
  // little of the stall spent on this process's CPU.
  assert.ok(logged.ownCpuMs < logged.stalledMs / 2, `ownCpuMs ${logged.ownCpuMs} of ${logged.stalledMs}`);
  assert.deepEqual(reports, [{ stalledMs: logged.stalledMs, ownCpuMs: logged.ownCpuMs, throttledMs: logged.throttledMs, rssMb: logged.rssMb }]);
});
