import { cpus } from "node:os";
import { getHeapStatistics } from "node:v8";

import { effectiveMemoryBytes, readFirstLine } from "./box-memory.js";

/**
 * Plan-aware runtime concurrency limits.
 *
 * The per-tenant runtime is one Node process on one VM whose size varies by
 * compute plan (the `nf-compute-200` default is 2 vCPU / 4 GB; others may be
 * larger). A single hardcoded cap either starves the big boxes or risks OOM on
 * the small ones, so we size the caps from the box's ACTUAL cgroup limits at
 * boot. CRITICAL: read the cgroup, NOT `/proc/meminfo`/`nproc` — in a container
 * those report the HOST. Confirmed on a live computer: meminfo shows 6 GB / 3 cpu
 * (host) while cgroup v2 shows the real 4 GB / 2 cpu pod limit.
 *
 * The binding constraint is memory: a burst of concurrent sandbox commands is
 * what OOMs the box. Measured on a 4 GB pod: clean through ~16
 * concurrent ~200 MB commands; the cgroup OOM-killer engages ~20 (≈ the 4 GB
 * limit) and kills the offending commands, not the server. So we hold back a
 * memory reserve and divide the rest by a per-command budget.
 *
 * Every derived value is overridable by its existing env var (operator wins);
 * absent → derived. The runtime logs what it resolved. Coefficient tunables:
 *   MASTRA_RUNTIME_MEM_RESERVE_GIB  RAM held back for the server + OS + headroom (default 1.0)
 *   MASTRA_SANDBOX_EXEC_MEM_GIB     RAM budget assumed per concurrent command (default 0.25)
 *   MASTRA_SANDBOX_BG_PROCESS_MEM_GIB  RAM budget assumed per detached background process (default 0.5)
 */

const GIB = 1024 ** 3;
const MAX_CAP = 32;
// The cloud host's 16 GB plan supplies 16384 decimal MB (15.26 GiB).
const LARGE_FOUR_CORE_MEMORY_BYTES = 16 * 1024 * 1e6;

/**
 * Floor: the pre-derivation constant, so no box gets a SMALLER analytical
 * budget than it had before. Ceiling: past this a runaway query should spill to
 * disk instead of competing with agent turns for the cgroup.
 */
const OBSERVABILITY_DUCKDB_MIN_MIB = 512;
const OBSERVABILITY_DUCKDB_MAX_MIB = 2048;
/** How much more the boot guard may ask for than the serving budget. */
const OBSERVABILITY_DUCKDB_BOOT_MULTIPLE = 4;
/** ...but never more than this share of usable memory, even at boot. */
const OBSERVABILITY_DUCKDB_BOOT_MAX_SHARE = 0.6;

export type DerivedLimits = {
  memGiB: number;
  cpuCount: number;
  sandboxExecConcurrency: number;
  /**
   * The auto-derived (pre-override) exec cap — the count that is memory-safe on
   * its own. The exec admission gate falls back to this when an operator raised
   * `MASTRA_SANDBOX_EXEC_CONCURRENCY` but live memory is unreadable, exactly as
   * `backgroundRunConcurrencySafe` does for the run lane.
   */
  sandboxExecConcurrencyAuto: number;
  /**
   * Cap on concurrently LIVE detached background processes (`execute_command`
   * with `background: true` → `sandbox.processes.spawn`). These bypass the
   * foreground exec gate — a queued detached process would hold its slot for
   * its whole lifetime — so over-cap spawns are REJECTED with a retryable
   * error instead of queued. Sized for the heavy-but-bounded case (a `claude`
   * or build session ≈ 0.4–0.5 GB measured), overridable via
   * `MASTRA_SANDBOX_BG_PROCESS_CONCURRENCY`.
   */
  backgroundProcessConcurrency: number;
  backgroundRunConcurrency: number;
  /** The auto-derived run cap before an operator override. */
  backgroundRunConcurrencyAuto: number;
  /** Conservative pre-uplift cap used when a configured memory reading is unavailable. */
  backgroundRunConcurrencySafe: number;
  backgroundRunPerAgentConcurrency: number;
  /**
   * Cap on concurrent inline `agent_run` dispatches across the runtime
   * (tools/dispatch-pool.ts). A dispatch is a whole agent turn running inside
   * a turn that is already live, so this is a fraction of `backgroundRun
   * Concurrency`; waiters queue FIFO behind it rather than being refused.
   */
  dispatchConcurrency: number;
  /** The auto-derived dispatch cap — the fail-safe ceiling when memory is unreadable. */
  dispatchConcurrencyAuto: number;
  /** How many dispatches one calling turn may hold open at once. */
  dispatchPerTurnConcurrency: number;
  backgroundRunAnthropicConcurrency: number;
  llmFetchStreamConcurrency: number;
  /**
   * Cap on agents whose browser may be LAUNCHED at the same time. Each browsing
   * agent drives its own Chromium against its own profile (tools/browser.ts), so
   * this is what stops N browsing agents from OOM-ing the box. Over-cap does not
   * queue or reject outright: the least-recently-used IDLE browser is closed to
   * make room (its profile is on the volume, so closing costs a relaunch, not a
   * session). Only when every live browser is mid-call does the launch fail, with
   * a retryable error. Overridable via `MASTRA_BROWSER_CONCURRENCY`.
   */
  browserConcurrency: number;
  /**
   * DuckDB's working-memory budget for the observability store, in MiB.
   *
   * Derived rather than fixed for the same reason as everything above: the
   * 512 MiB constant this replaces was measured on a 4 GB pod (2026-08-02/03,
   * when an unbounded DuckDB OOM-killed the server on every audit-page load).
   * When that computer was later resized to 8 GB the constant did not follow, so a
   * Traces query failed with `Out of Memory Error: 495.9 MiB/512.0 MiB used`
   * while ~5 GB of the box sat unused — the cap that fixed the first outage
   * caused the second.
   *
   * Unlike the transient caps, DuckDB gets only a SHARE of the usable budget:
   * its buffer cache is resident (that share is also what bounds the day-long
   * "idle creep" audit polling bakes into RSS), so a store at its ceiling and
   * runs at their cap is a state the box can really be in. Floored at the old
   * 512 MiB so no box regresses below today's behaviour, and ceilinged at
   * 2 GiB — past that a pathological query should spill to `<db>.tmp` rather
   * than take the whole box with it. Slow beats dead.
   */
  observabilityDuckDbMemoryMiB: number;
  /**
   * The budget the BOOT-time store guard may escalate to, in MiB.
   *
   * Deliberately far above `observabilityDuckDbMemoryMiB`, and safe precisely
   * because of WHEN it applies: the guard's connection is short-lived and runs
   * before any agent, browser or background run exists, so the box is as empty
   * as it will ever be. The serving budget cannot just be raised to match —
   * `memory_limit` is instance-global in DuckDB, so a number that is generous
   * at boot would still be in force at 3 a.m. with two Chromiums resident,
   * which is the OOM-kill this whole family of limits exists to prevent. A
   * separate short-lived instance is the only way to be generous exactly once.
   *
   * Sized as 4x the serving budget, ceilinged at 60% of usable so the escalated
   * attempt cannot itself be what the cgroup kills, and floored at the serving
   * budget so escalation is never a downgrade. On a 4 GB box that is
   * 512 -> 2048 MiB, which is what recovered one computer by hand on
   * 2026-08-21. Overridable via `MASTRA_OBSERVABILITY_DUCKDB_BOOT_MEMORY_MIB`.
   */
  observabilityDuckDbBootMemoryMiB: number;
  /**
   * DuckDB's disk-spill budget (`max_temp_directory_size`) for the
   * observability store, in GiB.
   *
   * Left unset, DuckDB derives this from whatever disk happens to be FREE on
   * the volume at the moment the database opens — an arbitrary, shifting bound
   * that hands heavy trace queries a different spill budget every boot and
   * surfaces as a traces-page 500 when the volume is tight
   * (2026-08-18). Fixed rather than derived: spill files are transient, the
   * budget just has to hold one pathological query's working set, and 4 GiB
   * covers the largest observability file we have seen (~4 GB)
   * while staying clear of the 10 GB volume. Overridable via
   * `MASTRA_OBSERVABILITY_DUCKDB_TEMP_GIB`.
   */
  observabilityDuckDbTempGiB: number;
  // Memory-aware admission (the dynamic gate UNDER backgroundRunConcurrency):
  // the count cap alone can't be right when per-run weight varies (a wave of
  // heavy runs OOM-crashes the box well before the count cap; light runs leave
  // the box idle at the same count). So the scheduler also refuses to START a
  // new run while the cgroup's working set (`readCgroupMemoryWorkingSetBytes`:
  // usage less dropped-first file cache) is at/above `memAdmitHighPct`,
  // and admits at most `memAdmitStep` new runs per scheduler tick so memory
  // feedback catches up before the next batch (avoids the thundering-herd that
  // a single high count cap caused). Tunables:
  //   MASTRA_BACKGROUND_RUN_MEM_HIGH_PCT  utilisation ceiling 0..1 (default 0.80;
  //                                       >=1 disables the gate)
  //   MASTRA_BACKGROUND_RUN_MEM_ADMIT_STEP max new runs admitted per tick (default 4)
  memAdmitHighPct: number;
  /** Background-run V8 heap watermark; independent of cgroup RAM, 0 or >=1 disables. */
  heapAdmitHighPct: number;
  memAdmitStep: number;
};

function floatFromEnv(name: string, value: string | undefined, fallback: number, min: number): number {
  if (!value) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min) throw new Error(`Invalid ${name}: ${value}`);
  return n;
}

function intOverride(name: string, value: string | undefined, derived: number, min = 1): number {
  if (!value) return derived;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min) throw new Error(`Invalid ${name}: ${value} (minimum ${min})`);
  return Math.trunc(n);
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/**
 * Pure derivation — unit-testable with synthetic memory/CPU/env. The module
 * binding below calls this with the real container limits.
 *
 * MIRRORED in the control plane at `src/lib/runtime/capacity.ts` (this app is a
 * standalone npm project, so it cannot be imported from there). Settings →
 * Runtime quotes those numbers to justify an upgrade, so changing a coefficient
 * here without changing it there makes the product quote caps the box doesn't
 * have. `capacity.test.ts` pins the whole table and will fail loudly.
 */
export function deriveLimits(opts: {
  memBytes: number;
  cpuCount: number;
  env?: NodeJS.ProcessEnv;
}): DerivedLimits {
  const env = opts.env ?? {};
  const memGiB = opts.memBytes / GIB;
  const cpuCount = Math.max(1, Math.trunc(opts.cpuCount));

  // Base reserve: the server process itself, minus its DuckDB buffer cache
  // (added separately below). Measured on a 4 vCPU / 7.63 GiB pod
  // (2026-08-21): 1.88 GiB resident at a fresh boot with ~20 agents loaded,
  // BEFORE the observability store warms. A leaner tenant sits under that, so
  // 1.0 remains the floor-ish default and the DuckDB term carries the part
  // that actually scales with the box.
  const baseReserveGiB = floatFromEnv(
    "MASTRA_RUNTIME_MEM_RESERVE_GIB",
    env.MASTRA_RUNTIME_MEM_RESERVE_GIB,
    1.0,
    0,
  );
  // Per-command RAM budget. The 4 GB pod sweep ran clean to N=16 at ~200 MB each
  // (cgroup OOM-killer only at ~20 ≈ the 4 GB limit), so 0.25 GiB (256 MB) is the
  // realistic typical command — generous without crowding the measured ceiling.
  // Heavier one-off commands are caught by the OOM-killer, which kills the
  // command, not the server (proven). Raise this if a tenant runs memory-heavy
  // commands and sees kills.
  const perCmdGiB = floatFromEnv("MASTRA_SANDBOX_EXEC_MEM_GIB", env.MASTRA_SANDBOX_EXEC_MEM_GIB, 0.25, 0.05);

  // DuckDB's buffer budget is RESERVED, not usable. It is derived before
  // `usableGiB` because it is part of the reserve: the store's cache is
  // resident for the life of the process once warmed, so counting it as space
  // for transient commands is what made every cap over-promise.
  //
  // Measured on one busy computer: idle RSS went 1.88 GiB at boot -> 2.77 GiB after two
  // days, and the ~0.9 GiB of "creep" tracks this budget filling (1024 MiB on
  // that box, against a 2.9 GB store on disk). The old flat 1.0 GiB reserve
  // charged none of it, so a 7.63 GiB box advertised 6.63 GiB of headroom it
  // did not have -- exec resolved to 27 against a measured OOM point of ~22.
  //
  // The share is taken against the PRE-reserve budget to keep the derivation
  // acyclic (the budget cannot depend on a reserve that depends on it).
  const duckShare = floatFromEnv(
    "MASTRA_OBSERVABILITY_DUCKDB_MEM_SHARE",
    env.MASTRA_OBSERVABILITY_DUCKDB_MEM_SHARE,
    0.15,
    0.01,
  );
  const preReserveGiB = Math.max(0.5, memGiB - baseReserveGiB);
  const duckAuto = clamp(
    Math.round((preReserveGiB * duckShare * 1024) / 16) * 16, // 16 MiB granularity
    OBSERVABILITY_DUCKDB_MIN_MIB,
    OBSERVABILITY_DUCKDB_MAX_MIB,
  );
  const duckMiB = intOverride(
    "MASTRA_OBSERVABILITY_DUCKDB_MEMORY_MIB",
    env.MASTRA_OBSERVABILITY_DUCKDB_MEMORY_MIB,
    duckAuto,
  );

  const reserveGiB = baseReserveGiB + duckMiB / 1024;
  const usableGiB = Math.max(0.5, memGiB - reserveGiB);

  // Foreground sandbox commands — the crash-class neck. Purely memory-bound.
  const execAuto = clamp(Math.round(usableGiB / perCmdGiB), 2, MAX_CAP);
  // Detached background processes: fewer, heavier (0.5 GiB assumed each — a
  // claude/build session, not a 200 MB one-shot). 4 GB box → 6.
  const perBgProcGiB = floatFromEnv(
    "MASTRA_SANDBOX_BG_PROCESS_MEM_GIB",
    env.MASTRA_SANDBOX_BG_PROCESS_MEM_GIB,
    0.5,
    0.05,
  );
  const bgProcAuto = clamp(Math.round(usableGiB / perBgProcGiB), 2, MAX_CAP);
  // Background agent runs. This budget used to be 0.5 GiB — the same number as
  // a detached background process — which was never measured against an actual
  // agent turn and double-charged for work the exec gate already bounds.
  //
  // Measured on one busy computer (2026-08-23), real runs enqueued at the runtime: 11 MB
  // per run with SEVEN executing concurrently, 1-32 MB across every wave, and
  // under half a core for the whole wave. A turn is LLM I/O-wait plus its
  // context in heap; the heavy part is the commands it spawns, and those are
  // charged to `exec` above. 0.15 GiB keeps a ~5x margin over the worst
  // measurement while no longer pinning the cap below what the box can do.
  //
  // The conservative CPU bound remains four runs/core. Only the measured
  // 4-core / 16 GB tier gets 24: the 2026-10-28 HQ text-stream benchmark supports
  // that uplift, not a universal six-runs/core rule (see runtime-scaling.md).
  const perRunGiB = floatFromEnv(
    "MASTRA_BACKGROUND_RUN_MEM_GIB",
    env.MASTRA_BACKGROUND_RUN_MEM_GIB,
    0.15,
    0.02,
  );
  const bgSafe = clamp(Math.min(Math.round(usableGiB / perRunGiB), cpuCount * 4), 2, MAX_CAP);
  const cpuRunCap = cpuCount === 4 && opts.memBytes >= LARGE_FOUR_CORE_MEMORY_BYTES ? 24 : cpuCount * 4;
  const bgAuto = clamp(Math.min(Math.round(usableGiB / perRunGiB), cpuRunCap), 2, MAX_CAP);
  // Inline `agent_run` dispatches (tools/dispatch-pool.ts). Each is a whole
  // agent turn like a background run, but it runs INSIDE a turn that is already
  // live and holds that turn open until it returns, so the pool is a fraction
  // of the run cap rather than all of it: dispatches must never crowd out the
  // interactive turns and background runs sharing the same box. A third of
  // `bgSafe`, floored at 2 (a parent plus its nested child) and ceilinged at 6.
  // One slot is always reserved for depth-2 work: the default 4 GB box has
  // 3 total slots and at most 2 first-level dispatches. Per-turn width is 3
  // on every box, so one message cannot take a bigger box's whole pool either.
  const dispatchAuto = clamp(Math.ceil(bgSafe / 3), 2, 6);
  const dispatchPerTurnAuto = 3;
  // Live Chromiums (one per browsing agent). A HEADED browser with its renderer
  // and GPU process measures ~0.6 GiB resident once a real page is loaded.
  //
  // Unlike the caps above, this one gets only a SHARE of the usable budget
  // rather than all of it. Those units are transient — a command exits, a run
  // ends, and the memory comes back — so each cap can assume it is the dominant
  // consumer of the moment. A browser is different: it stays resident between
  // turns (that IS the persistent session), so browsers at cap and runs at cap
  // are a state the box can actually be in. Handing browsers the whole budget
  // would let 5 idle Chromiums sit on a 4 GB box with nothing left to run an
  // agent. Half, floored at 1 (any box that can host the toolset can host one
  // browser) and ceilinged at 6 — no tenant browses with six agents at once.
  const perBrowserGiB = floatFromEnv(
    "MASTRA_BROWSER_MEM_GIB",
    env.MASTRA_BROWSER_MEM_GIB,
    0.6,
    0.1,
  );
  // Share of the usable budget browsers may hold. Raised 0.5 -> 0.6 alongside
  // the reserve fix, and only to CANCEL it: the old 0.5 was calibrated against
  // an inflated `usableGiB`, so charging the reserve honestly would have
  // silently cut a 4 GB box from two browsers to one. 0.6 of the corrected
  // budget reproduces the previous browser counts on every plan in the ladder,
  // which keeps this change about memory accounting and not about taking a
  // capability away.
  const browserShare = floatFromEnv(
    "MASTRA_BROWSER_BUDGET_SHARE",
    env.MASTRA_BROWSER_BUDGET_SHARE,
    0.6,
    0.1,
  );
  const browserAuto = clamp(Math.floor((usableGiB * browserShare) / perBrowserGiB), 1, 6);

  // The one-shot budget the boot guard may escalate to. See the field docs:
  // safe only because it applies to a short-lived pre-traffic connection.
  const duckBootAuto = clamp(
    duckMiB * OBSERVABILITY_DUCKDB_BOOT_MULTIPLE,
    duckMiB,
    Math.max(duckMiB, Math.floor(usableGiB * OBSERVABILITY_DUCKDB_BOOT_MAX_SHARE * 1024)),
  );

  return {
    memGiB,
    cpuCount,
    sandboxExecConcurrency: intOverride("MASTRA_SANDBOX_EXEC_CONCURRENCY", env.MASTRA_SANDBOX_EXEC_CONCURRENCY, execAuto),
    sandboxExecConcurrencyAuto: execAuto,
    backgroundProcessConcurrency: intOverride(
      "MASTRA_SANDBOX_BG_PROCESS_CONCURRENCY",
      env.MASTRA_SANDBOX_BG_PROCESS_CONCURRENCY,
      bgProcAuto,
    ),
    backgroundRunConcurrency: intOverride("MASTRA_BACKGROUND_RUN_CONCURRENCY", env.MASTRA_BACKGROUND_RUN_CONCURRENCY, bgAuto),
    backgroundRunConcurrencyAuto: bgAuto,
    backgroundRunConcurrencySafe: bgSafe,
    dispatchConcurrency: intOverride("MASTRA_DISPATCH_CONCURRENCY", env.MASTRA_DISPATCH_CONCURRENCY, dispatchAuto, 2),
    dispatchConcurrencyAuto: dispatchAuto,
    dispatchPerTurnConcurrency: intOverride(
      "MASTRA_DISPATCH_PER_TURN_CONCURRENCY",
      env.MASTRA_DISPATCH_PER_TURN_CONCURRENCY,
      dispatchPerTurnAuto,
    ),
    backgroundRunPerAgentConcurrency: intOverride(
      "MASTRA_BACKGROUND_RUN_PER_AGENT_CONCURRENCY",
      env.MASTRA_BACKGROUND_RUN_PER_AGENT_CONCURRENCY,
      // Keep one agent at the pre-uplift limit (8 on the 4-core tier).
      Math.max(1, Math.ceil(bgSafe / 2)),
    ),
    // Match the global run cap so Claude-on-Anthropic runs aren't pinned below it.
    backgroundRunAnthropicConcurrency: intOverride(
      "MASTRA_BACKGROUND_RUN_PROVIDER_CONCURRENCY_ANTHROPIC",
      env.MASTRA_BACKGROUND_RUN_PROVIDER_CONCURRENCY_ANTHROPIC,
      bgAuto,
    ),
    // Keep >= run concurrency so the LLM stream gate isn't the bottleneck.
    llmFetchStreamConcurrency: intOverride("LLM_FETCH_STREAM_CONCURRENCY", env.LLM_FETCH_STREAM_CONCURRENCY, bgAuto + 2),
    browserConcurrency: intOverride("MASTRA_BROWSER_CONCURRENCY", env.MASTRA_BROWSER_CONCURRENCY, browserAuto),
    observabilityDuckDbMemoryMiB: intOverride(
      "MASTRA_OBSERVABILITY_DUCKDB_MEMORY_MIB",
      env.MASTRA_OBSERVABILITY_DUCKDB_MEMORY_MIB,
      duckAuto,
    ),
    observabilityDuckDbBootMemoryMiB: intOverride(
      "MASTRA_OBSERVABILITY_DUCKDB_BOOT_MEMORY_MIB",
      env.MASTRA_OBSERVABILITY_DUCKDB_BOOT_MEMORY_MIB,
      duckBootAuto,
    ),
    observabilityDuckDbTempGiB: intOverride(
      "MASTRA_OBSERVABILITY_DUCKDB_TEMP_GIB",
      env.MASTRA_OBSERVABILITY_DUCKDB_TEMP_GIB,
      4,
    ),
    memAdmitHighPct: floatFromEnv("MASTRA_BACKGROUND_RUN_MEM_HIGH_PCT", env.MASTRA_BACKGROUND_RUN_MEM_HIGH_PCT, 0.8, 0),
    heapAdmitHighPct: floatFromEnv("MASTRA_BACKGROUND_RUN_HEAP_HIGH_PCT", env.MASTRA_BACKGROUND_RUN_HEAP_HIGH_PCT, 0.8, 0),
    memAdmitStep: intOverride("MASTRA_BACKGROUND_RUN_MEM_ADMIT_STEP", env.MASTRA_BACKGROUND_RUN_MEM_ADMIT_STEP, 4),
  };
}

export type HeapMemoryUsage = { currentBytes: number; limitBytes: number };
export type AdmissionDecision = {
  capacity: number;
  utilPct: number | null;
  heapUtilPct?: number | null;
  throttled: boolean;
};

/**
 * Pure admission decision (unit-testable; the live wrapper below feeds it the
 * cgroup reading, plus V8 heap usage for background runs).
 *   - countCap / activeCount: the static run cap and how many are running now
 *   - currentBytes / limitBytes: live cgroup usage and the box's memory limit
 *     (currentBytes null with the gate enabled → fall back to safeCap)
 *   - highPct: utilisation ceiling (0..1); step: max new admits per tick
 */
export function decideAdmission(params: {
  countCap: number;
  activeCount: number;
  currentBytes: number | null;
  limitBytes: number;
  highPct: number;
  step: number;
  /** Fail-safe ceiling when the gate is configured but memory is unreadable. */
  safeCap: number;
  /** Background runs also check the process heap, which can fill before RAM. */
  heap?: { usage: HeapMemoryUsage | null; highPct: number };
}): AdmissionDecision {
  const { countCap, activeCount, currentBytes, limitBytes, highPct, step, safeCap, heap } = params;
  const base = Math.max(0, countCap - activeCount);
  if (base === 0) return { capacity: 0, utilPct: null, throttled: false };
  // The gate is *configured* by env/box, independent of whether we can read
  // memory right now. highPct>=1 means an operator explicitly disabled it.
  const gateConfigured = highPct > 0 && highPct < 1 && limitBytes > 0;
  const heapConfigured = heap != null && heap.highPct > 0 && heap.highPct < 1;
  if (!gateConfigured && !heapConfigured) return { capacity: base, utilPct: null, throttled: false };
  const utilisation = (current: number | null | undefined, limit: number | undefined) =>
    current != null && Number.isFinite(current) && current >= 0 &&
    limit != null && Number.isFinite(limit) && limit > 0 ? current / limit : null;
  const util = gateConfigured ? utilisation(currentBytes, limitBytes) : null;
  const heapUtil = heapConfigured ? utilisation(heap.usage?.currentBytes, heap.usage?.limitBytes) : null;
  const readings = {
    utilPct: util == null ? null : Math.round(util * 100),
    ...(heapConfigured ? { heapUtilPct: heapUtil == null ? null : Math.round(heapUtil * 100) } : {}),
  };
  const over = (util != null && util >= highPct) || (heapUtil != null && heap != null && heapUtil >= heap.highPct);
  if (over) {
    // Either known pressure signal wins even if the other is unreadable.
    // Keep the existing idle-lane exception to avoid a permanently stuck queue.
    // Admission cannot prevent already-running work from growing or fix leaks.
    return { capacity: activeCount === 0 ? Math.min(base, 1) : 0, ...readings, throttled: true };
  }
  if ((gateConfigured && util == null) || (heapConfigured && heapUtil == null)) {
    const safeCapacity = Math.max(0, Math.min(countCap, safeCap) - activeCount);
    // Background runs still ramp while blind; preserve other lanes' fallback.
    const capacity = heapConfigured ? Math.min(safeCapacity, step) : safeCapacity;
    return { capacity, ...readings, throttled: safeCapacity < base };
  }
  // Under the watermark: admit, but only a ramp step so memory feedback catches up.
  return { capacity: Math.min(base, step), ...readings, throttled: false };
}

/** Read the V8 limit actually in force, including any Node heap-size override. */
export function readHeapMemoryUsage(): HeapMemoryUsage | null {
  try {
    const { used_heap_size, heap_size_limit } = getHeapStatistics();
    return { currentBytes: used_heap_size, limitBytes: heap_size_limit };
  } catch {
    return null;
  }
}

/**
 * Live cgroup memory WORKING SET in bytes: usage (v2 `memory.current`, then v1
 * `memory.usage_in_bytes`) less the inactive file cache (`inactive_file`, v1
 * `total_inactive_file`). That is the kubelet's working set, the figure
 * Kubernetes evicts on, and what every memory admission gate compares to the
 * limit (background runs, sandbox commands, inline dispatches).
 *
 * Raw usage is the wrong figure because it counts every file the box has read,
 * and that cache keeps growing until it meets the limit. The kernel drops
 * inactive cache first when a program needs the room, long before it would
 * OOM. Measured on the Mac edition's 4 GiB agent computer, 2026-12-06: usage
 * read 84% while programs held 1.25 GiB and file cache 2.0 GiB (0.86 GiB
 * inactive), so the gate saw a full box and one agent's reply held every other
 * agent's reply back (Codex Ada waited 25.6 s behind Claude Code Cody); the
 * working set read 63%. Active file cache stays counted (dropping it costs
 * re-reads), and so does shmem, which sits on the anon lists.
 *
 * Unlike `process.memoryUsage().rss`, the cgroup INCLUDES the child processes
 * the sandbox spawns — the memory that actually OOMs the box — which is why the
 * background admission gate needs BOTH cgroup and heap. Returns null when usage
 * is unreadable (local dev / non-cgroup host) so callers can fall back to the
 * count cap; an unreadable `memory.stat` falls back to raw usage.
 */
export function readCgroupMemoryWorkingSetBytes(): number | null {
  const v2 = readFirstLine("/sys/fs/cgroup/memory.current");
  if (v2) {
    const n = Number(v2);
    if (Number.isFinite(n) && n > 0) {
      return cgroupWorkingSetBytes(n, readFirstLine("/sys/fs/cgroup/memory.stat"), "inactive_file");
    }
  }
  const v1 = readFirstLine("/sys/fs/cgroup/memory/memory.usage_in_bytes");
  if (v1) {
    const n = Number(v1);
    if (Number.isFinite(n) && n > 0) {
      return cgroupWorkingSetBytes(
        n,
        readFirstLine("/sys/fs/cgroup/memory/memory.stat"),
        "total_inactive_file",
      );
    }
  }
  return null;
}

/**
 * Usage less the `inactiveKey` line of a cgroup `memory.stat`. A missing or
 * unparsable line, or one at least as large as usage (a misread: the kubelet
 * would clamp to 0), keeps raw usage, so a bad read can only make the gates
 * more careful. Exported for tests.
 */
export function cgroupWorkingSetBytes(
  usageBytes: number,
  memoryStat: string | null,
  inactiveKey: "inactive_file" | "total_inactive_file",
): number {
  const inactive = memoryStatValue(memoryStat, inactiveKey);
  if (inactive == null || inactive <= 0 || inactive >= usageBytes) return usageBytes;
  return usageBytes - inactive;
}

function memoryStatValue(memoryStat: string | null, key: string): number | null {
  if (!memoryStat) return null;
  for (const line of memoryStat.split("\n")) {
    const [name, value] = line.trim().split(/\s+/);
    if (name !== key) continue;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Effective CPU count from the cgroup quota (v2 then v1), else online CPUs. */
function effectiveCpus(): number {
  const online = Math.max(1, cpus().length);
  const v2 = readFirstLine("/sys/fs/cgroup/cpu.max");
  if (v2) {
    const [q, p] = v2.split(/\s+/);
    if (q && q !== "max") {
      const quota = Number(q);
      const period = Number(p);
      if (quota > 0 && period > 0) return Math.max(1, Math.round(quota / period));
    }
  }
  const quota = Number(readFirstLine("/sys/fs/cgroup/cpu/cpu.cfs_quota_us"));
  const period = Number(readFirstLine("/sys/fs/cgroup/cpu/cpu.cfs_period_us"));
  if (quota > 0 && period > 0) return Math.max(1, Math.round(quota / period));
  return online;
}

/** The effective memory limit (bytes) the admission gate measures utilisation against. */
export const MEMORY_LIMIT_BYTES: number = effectiveMemoryBytes();

export const RUNTIME_LIMITS: DerivedLimits = deriveLimits({
  memBytes: MEMORY_LIMIT_BYTES,
  cpuCount: effectiveCpus(),
  env: process.env,
});

// Concurrency caps are otherwise invisible; surface what we resolved at boot.
console.log(
  `[runtime-limits] mem=${RUNTIME_LIMITS.memGiB.toFixed(2)}GiB cpu=${RUNTIME_LIMITS.cpuCount} -> ` +
    `exec=${RUNTIME_LIMITS.sandboxExecConcurrency} bgProc=${RUNTIME_LIMITS.backgroundProcessConcurrency} ` +
    `bg=${RUNTIME_LIMITS.backgroundRunConcurrency} ` +
    `perAgent=${RUNTIME_LIMITS.backgroundRunPerAgentConcurrency} ` +
    `anthropic=${RUNTIME_LIMITS.backgroundRunAnthropicConcurrency} ` +
    `stream=${RUNTIME_LIMITS.llmFetchStreamConcurrency} ` +
    `browsers=${RUNTIME_LIMITS.browserConcurrency} ` +
    `dispatch=${RUNTIME_LIMITS.dispatchConcurrency}/turn${RUNTIME_LIMITS.dispatchPerTurnConcurrency} ` +
    `duckdb=${RUNTIME_LIMITS.observabilityDuckDbMemoryMiB}MiB(boot${RUNTIME_LIMITS.observabilityDuckDbBootMemoryMiB})/spill${RUNTIME_LIMITS.observabilityDuckDbTempGiB}GiB ` +
    `memAdmit=${RUNTIME_LIMITS.memAdmitHighPct >= 1 ? "off" : `${Math.round(RUNTIME_LIMITS.memAdmitHighPct * 100)}%`}/step${RUNTIME_LIMITS.memAdmitStep}/safe${RUNTIME_LIMITS.backgroundRunConcurrencySafe} ` +
    `heapAdmit=${RUNTIME_LIMITS.heapAdmitHighPct >= 1 ? "off" : `${Math.round(RUNTIME_LIMITS.heapAdmitHighPct * 100)}%`} ` +
    // The limit in force: Node's own default, or the entrypoint's
    // --max-old-space-size sized to the box (heap-limit.ts).
    `heap=${Math.round((readHeapMemoryUsage()?.limitBytes ?? 0) / 1024 ** 2)}MiB`,
);
