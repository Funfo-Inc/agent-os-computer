import { RUNTIME_PLANS, type RuntimePlan } from "@/lib/runtime/plans";

/**
 * "Is this workspace outgrowing its box?" — the read-only half of Settings →
 * Runtime. Client-safe (plain data + arithmetic, no server imports) so the
 * route computes it and the card renders the same type.
 *
 * The question we answer is deliberately narrow: did agent runs sit WAITING
 * because the runtime was already at its concurrency limit? That is the one
 * symptom a bigger plan reliably fixes. Runs that are merely slow (a slow model,
 * a long tool call) show up as long RUNNING time and are ignored — no plan
 * change would help them, and implying otherwise would be selling a fix that
 * doesn't work.
 *
 * Every judgement here is biased toward silence. Asking someone to pay more is
 * the kind of claim that has to be right, so the rules below under-report on
 * purpose (see `assessCapacityPressure`).
 */

/**
 * MIRROR of `deriveLimits` in apps/mastra-runtime/src/runtime-limits.ts.
 *
 * It can't be imported: `apps/mastra-runtime` is a standalone npm project, not
 * part of the pnpm workspace (AGENTS.md). So the coefficients are duplicated
 * here, and `capacity.test.ts` pins the resulting numbers for every plan on the
 * ladder — if the runtime's formula changes, that test fails and names the new
 * expected values instead of letting the UI quote stale caps.
 *
 * Caveat: a runtime whose operator set `MASTRA_BACKGROUND_RUN_CONCURRENCY` (or
 * a sibling override) runs a cap we can't see from here. Those are deliberate
 * operator actions on individual boxes, and the effect is a wrong number in an
 * advisory banner, not a wrong resize.
 */
const BASE_MEM_RESERVE_GIB = 1.0;
const PER_COMMAND_GIB = 0.25;
const PER_BG_PROCESS_GIB = 0.5;
/** Measured, not assumed — see the runtime's note. Was 0.5 GiB. */
const PER_RUN_GIB = 0.15;
const PER_BROWSER_GIB = 0.6;
/** Browsers stay resident between turns, so they budget against a share of the box. */
const BROWSER_BUDGET_SHARE = 0.6;
const MAX_BROWSERS = 6;
const RUNS_PER_VCPU = 4;
const MAX_CAP = 32;
/** DuckDB's resident buffer budget is part of the reserve, and scales with the box. */
const DUCKDB_MEM_SHARE = 0.15;
const DUCKDB_MIN_MIB = 512;
const DUCKDB_MAX_MIB = 2048;

/**
 * A plan's RAM in real GiB.
 *
 * `memoryGb` is the provider's marketing number, and the cloud host sizes pods in
 * MB=10^6 — so its "8 GB" plan is 8192 × 10^6 bytes, which the kernel reports
 * as 7.63 GiB. Treating 8 as 8 GiB (which this module used to do) inflated
 * every derived number: the UI quoted a run cap of 14 for nf-compute-400 while
 * the box itself resolved 13 at boot. Convert once, here.
 */
function planMemGiB(plan: RuntimePlan): number {
  return (plan.memoryGb * 1024 * 1e6) / 1024 ** 3;
}

export type PlanConcurrency = {
  /** Agent runs that may execute at once. */
  runs: number;
  /** Sandbox commands that may execute at once (the rest queue). */
  commands: number;
  /** Detached background processes that may be live at once (over-cap is REJECTED). */
  backgroundProcesses: number;
  /**
   * Agents whose browser may be launched at once — one Chromium per browsing
   * agent. Over-cap closes the least-recently-used idle browser rather than
   * failing, so this bounds memory, not what a tenant can attempt.
   */
  browsers: number;
};

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/** What a given compute plan will derive at boot. */
export function planConcurrency(plan: RuntimePlan): PlanConcurrency {
  const memGiB = planMemGiB(plan);
  // The DuckDB buffer budget is reserved, not usable — it stays resident once
  // the observability store warms. Derived from the pre-reserve budget so the
  // arithmetic stays acyclic, exactly as the runtime does it.
  const preReserveGiB = Math.max(0.5, memGiB - BASE_MEM_RESERVE_GIB);
  const duckMiB = clamp(
    Math.round((preReserveGiB * DUCKDB_MEM_SHARE * 1024) / 16) * 16,
    DUCKDB_MIN_MIB,
    DUCKDB_MAX_MIB,
  );
  const usableGiB = Math.max(0.5, memGiB - BASE_MEM_RESERVE_GIB - duckMiB / 1024);
  // Measured 4-core / 16 GB tier; smaller/other CPU tiers retain four runs/core.
  const cpuRunCap = plan.vcpu === 4 && plan.memoryGb >= 16 ? 24 : plan.vcpu * RUNS_PER_VCPU;
  return {
    commands: clamp(Math.round(usableGiB / PER_COMMAND_GIB), 2, MAX_CAP),
    backgroundProcesses: clamp(Math.round(usableGiB / PER_BG_PROCESS_GIB), 2, MAX_CAP),
    // Runs are also CPU-bounded so a wave can't peg the event loop.
    runs: clamp(
      Math.min(Math.round(usableGiB / PER_RUN_GIB), cpuRunCap),
      2,
      MAX_CAP,
    ),
    browsers: clamp(
      Math.floor((usableGiB * BROWSER_BUDGET_SHARE) / PER_BROWSER_GIB),
      1,
      MAX_BROWSERS,
    ),
  };
}

/** The columns `assessCapacityPressure` needs from `background_agent_runs`. */
export type CapacityRun = {
  /** When the run was enqueued (row insert, status `queued`). */
  createdAt: string;
  /** When it flipped to `running`, or null if it never did. */
  startedAt: string | null;
  /** When it reached a terminal status, or null if still going. */
  completedAt: string | null;
};

export type CapacityPressure = {
  windowDays: number;
  /** Runs that waited past the threshold while the runtime was already at its cap. */
  delayedRuns: number;
  /** The longest such wait, whole seconds. */
  longestWaitSeconds: number;
  /** Concurrent-run cap of the plan the workspace is on today. */
  runCap: number;
  /** Cheapest ladder plan that actually raises `runCap`, or null at the top. */
  recommendedPlan: RuntimePlan | null;
  /** The cap that plan would derive. Null when there's nothing to recommend. */
  recommendedRunCap: number | null;
};

/** How far back we look. Long enough to cover a normal work week. */
export const CAPACITY_WINDOW_DAYS = 7;

/**
 * A wait this long is not scheduling jitter. Generous on purpose: `started_at`
 * is stamped when the control plane OBSERVES the flip to `running`, so it
 * carries some observation lag, and we'd rather absorb that than count it.
 */
const MIN_WAIT_MS = 60_000;

/** One bad afternoon isn't a capacity problem; a pattern is. */
const MIN_DELAYED_RUNS = 3;

/**
 * Longest span a run is assumed to occupy a slot when its completion was never
 * recorded. Orphaned rows exist (hence `recoverOrphanedRuns` in the runtime), and
 * an un-terminated row would otherwise read as "running" for the rest of the
 * window and manufacture saturation out of a single stuck record.
 */
const MAX_ASSUMED_RUN_MS = 60 * 60_000;

function ms(value: string | null): number | null {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

/**
 * Decide whether to tell this workspace its runtime is too small.
 *
 * Returns null — stay quiet — unless BOTH hold, for at least `MIN_DELAYED_RUNS`
 * runs in the window:
 *
 *   1. the run waited more than a minute between enqueue and start, and
 *   2. at the moment it finally started, the workspace was ALREADY running its
 *      full cap.
 *
 * Rule 2 is what makes this safe to show. A scale-to-zero cold start also
 * produces a long wait, and without the second leg we would tell someone whose
 * box was merely ASLEEP to spend another $24-48/mo — a bill for nothing, from a
 * system claiming to help. When the box was asleep, concurrency at start is ~0
 * and we say nothing.
 *
 * Two known under-reports, both preferred to the alternative:
 *   - the runtime's memory admission gate can defer runs BELOW the count cap
 *     (heavy runs, cgroup at 80%); concurrency then reads under cap and we stay
 *     quiet.
 *   - the per-agent sub-cap can queue one busy agent while
 *     the box has room. That is a bigger box's problem to solve too, but it's
 *     weaker evidence, so it isn't counted.
 */
export function assessCapacityPressure(input: {
  runs: CapacityRun[];
  /** The plan the workspace is on. Null for an out-of-ladder plan — we don't guess. */
  plan: RuntimePlan | null;
  windowDays?: number;
  now?: number;
}): CapacityPressure | null {
  const { plan } = input;
  if (!plan) return null;

  const now = input.now ?? Date.now();
  const windowDays = input.windowDays ?? CAPACITY_WINDOW_DAYS;
  const runCap = planConcurrency(plan).runs;

  // Normalize once: [start, end) slots for everything that actually ran.
  const slots: { start: number; end: number }[] = [];
  for (const run of input.runs) {
    const start = ms(run.startedAt);
    if (start === null) continue;
    const done = ms(run.completedAt);
    slots.push({
      start,
      end: Math.min(done ?? now, start + MAX_ASSUMED_RUN_MS),
    });
  }

  let delayedRuns = 0;
  let longestWaitMs = 0;
  for (const run of input.runs) {
    const start = ms(run.startedAt);
    const created = ms(run.createdAt);
    if (start === null || created === null) continue;
    const waited = start - created;
    if (waited < MIN_WAIT_MS) continue;

    // How many OTHER runs held a slot at the instant this one got in.
    let concurrent = 0;
    for (const slot of slots) {
      if (slot.start < start && slot.end > start) concurrent += 1;
    }
    if (concurrent < runCap) continue;

    delayedRuns += 1;
    if (waited > longestWaitMs) longestWaitMs = waited;
  }

  if (delayedRuns < MIN_DELAYED_RUNS) return null;

  // Cheapest plan that genuinely raises the cap — not the biggest. Someone
  // whose ceiling goes 6 → 8 for $24 shouldn't be steered to $48 by default;
  // the full ladder is one click away in the same dialog.
  const recommendedPlan =
    [...RUNTIME_PLANS]
      .sort((a, b) => a.monthlyUsd - b.monthlyUsd)
      .find((candidate) => planConcurrency(candidate).runs > runCap) ?? null;

  return {
    windowDays,
    delayedRuns,
    longestWaitSeconds: Math.round(longestWaitMs / 1000),
    runCap,
    recommendedPlan,
    recommendedRunCap: recommendedPlan ? planConcurrency(recommendedPlan).runs : null,
  };
}
