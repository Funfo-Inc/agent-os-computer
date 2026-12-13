// Records each time this agent computer's event loop stands still.
//
// On 2026-12-09 one agent computer was out of the cloud host's rotation for about
// a minute: its readiness check (`/health`, 3 s timeout, three failures in a
// row) failed while the container ran on, and nothing in its logs said why.
// The check only fails like that when this process can't answer a trivial
// request for seconds, so each stall is recorded with where the time went:
//
//  - `ownCpuMs` close to `stalledMs`: this process was busy, some synchronous
//    work held the loop;
//  - `throttledMs` high: the container hit its CPU limit, which the agents'
//    own commands (a build, a video render) can use up;
//  - both low: the process waited on something outside it (the host, disk).
//
// Two places, by size:
//  - a log line for every stall of 2 s or more, in the computer's logs
//    (`scripts/_nf-logs-window.mts <service> <from> <to> "event loop stalled"`);
//  - a Sentry warning in the runtime fleet's project for one of 3 s or more,
//    the readiness check's timeout (a shorter stall never fails it), at most
//    once an hour per computer, so a computer that stays busy can't flood it.
//    The numbers ride along; the logs hold every stall.

import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

/** How often the timer expects to fire. */
const CHECK_EVERY_MS = 500;
/** Late by this much or more is a stall, logged: two-thirds of the readiness timeout. */
const LOG_STALL_MS = 2_000;
/** A stall this long fails a readiness check, so it is reported to Sentry. */
const REPORT_STALL_MS = 3_000;
/** At most one Sentry report per computer in this long. */
const REPORT_EVERY_MS = 60 * 60 * 1000;
/** cgroup v2: the container's CPU accounting, `throttled_usec` included. */
const CPU_STAT = "/sys/fs/cgroup/cpu.stat";

export type LoopSample = {
  /** `performance.now()` when the timer fired. */
  at: number;
  /** This process's CPU time so far (user + system), in microseconds. */
  cpuMicros: number;
  /** The container's CPU-limit throttling so far, in microseconds; null when unreadable. */
  throttledMicros: number | null;
};

export type Stall = {
  stalledMs: number;
  ownCpuMs: number;
  throttledMs: number | null;
  rssMb: number;
};

/** `throttled_usec` from a cgroup v2 `cpu.stat`, or null when it has none. */
export function parseThrottledMicros(cpuStat: string | null): number | null {
  const match = cpuStat ? /^throttled_usec (\d+)$/m.exec(cpuStat) : null;
  return match ? Number(match[1]) : null;
}

/** The stall between two samples, or null when the loop kept turning. */
export function measureStall(
  previous: LoopSample,
  current: LoopSample,
  rssBytes: number,
  { intervalMs = CHECK_EVERY_MS, thresholdMs = LOG_STALL_MS } = {},
): Stall | null {
  const stalledMs = current.at - previous.at - intervalMs;
  if (stalledMs < thresholdMs) return null;
  const throttled = previous.throttledMicros !== null && current.throttledMicros !== null
    ? Math.max(0, current.throttledMicros - previous.throttledMicros)
    : null;
  return {
    stalledMs: Math.round(stalledMs),
    ownCpuMs: Math.round((current.cpuMicros - previous.cpuMicros) / 1000),
    throttledMs: throttled === null ? null : Math.round(throttled / 1000),
    rssMb: Math.round(rssBytes / (1024 * 1024)),
  };
}

/** Whether this stall goes to Sentry: long enough to fail a readiness check, and none reported this hour. */
export function shouldReport(stall: Stall, lastReportAt: number | null, at: number): boolean {
  return stall.stalledMs >= REPORT_STALL_MS && (lastReportAt === null || at - lastReportAt >= REPORT_EVERY_MS);
}

function readCpuStat(): string | null {
  try {
    return readFileSync(CPU_STAT, "utf8");
  } catch {
    return null;
  }
}

function sample(): LoopSample {
  const { user, system } = process.cpuUsage();
  // A few dozen bytes from the kernel every half second; read synchronously so
  // the reading belongs to this tick, not to whenever a callback got to run.
  return { at: performance.now(), cpuMicros: user + system, throttledMicros: parseThrottledMicros(readCpuStat()) };
}

/** Start watching. The timer is `unref`ed, so it never keeps the process alive. */
export function startEventLoopStallLog({
  log = (line: string) => console.warn(line),
  report,
}: {
  log?: (line: string) => void;
  report?: (stall: Stall) => void;
} = {}): () => void {
  let previous = sample();
  let lastReportAt: number | null = null;
  const timer = setInterval(() => {
    const current = sample();
    const stall = measureStall(previous, current, process.memoryUsage.rss());
    previous = current;
    if (!stall) return;
    log(JSON.stringify({ level: "warn", msg: "event loop stalled", ...stall }));
    if (report && shouldReport(stall, lastReportAt, current.at)) {
      lastReportAt = current.at;
      report(stall);
    }
  }, CHECK_EVERY_MS);
  timer.unref();
  return () => clearInterval(timer);
}
