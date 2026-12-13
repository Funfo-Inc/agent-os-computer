/**
 * Per-agent daily usage for days that have left the hot observability store
 * (`observability_daily_usage`). The retention sweep records a day's tokens and
 * runs right before it archives that day, so the Audit Overview can keep
 * covering its whole range after the runtime has let those days go.
 *
 * Pure helpers only — the Supabase reads/writes live in `daily-usage-store.ts`.
 */

import type { RuntimeAgentTokenUsage } from "./agent-token-usage";
import type { DateWindow } from "./runtime-usage";

export type DailyUsageSource = "hot" | "recovered";

export type DailyUsageRow = {
  day: string;
  /** '' = usage no agent could be credited with. */
  agent_slug: string;
  source: DailyUsageSource;
  input_tokens: number;
  output_tokens: number;
  runs: number;
  error_runs: number;
};

export type DailyUsageAgent = {
  slug: string | null;
  inputTokens: number;
  outputTokens: number;
  runs: number;
  errorRuns: number;
};

export type TraceGroup = {
  slug: string | null;
  name: string;
  completed: number;
  errors: number;
  running: number;
  total: number;
};

export function utcDay(iso: string): string {
  return new Date(iso).toISOString().slice(0, 10);
}

export function addDays(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/** The whole UTC day `day`, as the inclusive window the runtime filters take. */
export function dayWindow(day: string): DateWindow {
  return { start: `${day}T00:00:00.000Z`, end: `${day}T23:59:59.999Z` };
}

/**
 * Whether rollups take part in `window` at all. A rollup counts its whole UTC
 * day, so a window shorter than a day (the Overview's 1h range) would report
 * every touched day in full. Such a window is never archived either — the sweep
 * keeps at least the last full day hot — so the runtime alone answers it.
 */
export function windowUsesRollups(window: DateWindow): boolean {
  return Date.parse(window.end) - Date.parse(window.start) >= 24 * 60 * 60 * 1000;
}

/**
 * The slice of `window` the runtime should still be asked for. A day with a
 * `hot` rollup has left (or is leaving) the hot store and is counted from the
 * rollup, so the runtime's part starts the day after the newest one. Null when
 * the whole window is already covered by rollups.
 */
export function runtimeWindowAfter(
  window: DateWindow,
  lastHotDay: string | null,
): DateWindow | null {
  if (!lastHotDay) return window;
  const boundary = `${addDays(lastHotDay, 1)}T00:00:00.000Z`;
  if (boundary <= window.start) return window;
  if (boundary >= window.end) return null;
  return { start: boundary, end: window.end };
}

/**
 * Rollup rows that belong to `window`, summed per agent. Granularity is the
 * UTC day: the day the window starts in counts whole, so a 7-day window can
 * include up to a day more history than the live part would. `hot` rows are
 * counted only up to `lastHotDay` (they all are, by construction); `recovered`
 * rows never overlap the hot store and always count.
 */
export function sumDailyUsage(rows: DailyUsageRow[], window: DateWindow): DailyUsageAgent[] {
  const startDay = utcDay(window.start);
  const endDay = utcDay(window.end);
  const bySlug = new Map<string, DailyUsageAgent>();
  for (const row of rows) {
    if (row.day < startDay || row.day > endDay) continue;
    const agent = bySlug.get(row.agent_slug) ?? {
      slug: row.agent_slug || null,
      inputTokens: 0,
      outputTokens: 0,
      runs: 0,
      errorRuns: 0,
    };
    agent.inputTokens += Number(row.input_tokens) || 0;
    agent.outputTokens += Number(row.output_tokens) || 0;
    agent.runs += Number(row.runs) || 0;
    agent.errorRuns += Number(row.error_runs) || 0;
    bySlug.set(row.agent_slug, agent);
  }
  return [...bySlug.values()];
}

/** Runtime per-agent tokens plus rollup tokens, keyed by slug. */
export function mergeTokenUsage(
  runtime: RuntimeAgentTokenUsage[],
  rollup: DailyUsageAgent[],
): RuntimeAgentTokenUsage[] {
  const agents = new Map<string | null, RuntimeAgentTokenUsage>();
  for (const agent of runtime) agents.set(agent.slug, { ...agent });
  for (const day of rollup) {
    if (day.inputTokens === 0 && day.outputTokens === 0) continue;
    const agent = agents.get(day.slug) ?? {
      slug: day.slug,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCost: null,
      costUnit: null,
    };
    agent.inputTokens += day.inputTokens;
    agent.outputTokens += day.outputTokens;
    agent.totalTokens = agent.inputTokens + agent.outputTokens;
    agents.set(day.slug, agent);
  }
  return [...agents.values()].sort(
    (a, b) => b.totalTokens - a.totalTokens || (a.slug ?? "").localeCompare(b.slug ?? ""),
  );
}

/** Runtime trace groups plus rollup run counts, keyed by slug. */
export function mergeTraceGroups(runtime: TraceGroup[], rollup: DailyUsageAgent[]): TraceGroup[] {
  const groups = new Map<string | null, TraceGroup>();
  for (const group of runtime) groups.set(group.slug, { ...group });
  for (const day of rollup) {
    if (day.runs === 0) continue;
    const group = groups.get(day.slug) ?? {
      slug: day.slug,
      name: day.slug ?? "Unknown",
      completed: 0,
      errors: 0,
      running: 0,
      total: 0,
    };
    group.total += day.runs;
    group.errors += day.errorRuns;
    // A rolled-up day is over, so whatever did not error is done.
    group.completed += day.runs - day.errorRuns;
    groups.set(day.slug, group);
  }
  return [...groups.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

/** One day's rollup rows from the runtime's per-agent tokens and trace volume. */
export function dailyUsageRows(
  day: string,
  source: DailyUsageSource,
  tokens: RuntimeAgentTokenUsage[],
  traces: TraceGroup[],
): DailyUsageRow[] {
  const rows = new Map<string, DailyUsageRow>();
  const row = (slug: string | null) => {
    const key = slug ?? "";
    const existing = rows.get(key);
    if (existing) return existing;
    const created: DailyUsageRow = {
      day,
      agent_slug: key,
      source,
      input_tokens: 0,
      output_tokens: 0,
      runs: 0,
      error_runs: 0,
    };
    rows.set(key, created);
    return created;
  };
  for (const agent of tokens) {
    const r = row(agent.slug);
    r.input_tokens += agent.inputTokens;
    r.output_tokens += agent.outputTokens;
  }
  for (const group of traces) {
    const r = row(group.slug);
    r.runs += group.total;
    r.error_runs += group.errors;
  }
  return [...rows.values()];
}

/**
 * Field-wise max of a re-computed day against what is already stored. A sweep
 * pass that dies between exporting a day's spans and its metrics re-plans the
 * day on the next pass with half its rows gone; recomputing from that remnant
 * must not overwrite the full numbers recorded the first time.
 */
export function maxMergeDailyUsage(
  existing: DailyUsageRow[],
  fresh: DailyUsageRow[],
): DailyUsageRow[] {
  const merged = new Map<string, DailyUsageRow>();
  for (const row of existing) merged.set(row.agent_slug, { ...row });
  for (const row of fresh) {
    const prior = merged.get(row.agent_slug);
    merged.set(
      row.agent_slug,
      prior
        ? {
            ...row,
            input_tokens: Math.max(prior.input_tokens, row.input_tokens),
            output_tokens: Math.max(prior.output_tokens, row.output_tokens),
            runs: Math.max(prior.runs, row.runs),
            error_runs: Math.max(prior.error_runs, row.error_runs),
          }
        : row,
    );
  }
  return [...merged.values()];
}
