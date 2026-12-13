import type { DailyUsageRow } from "./daily-usage";
import type { DateWindow, RuntimeFetch } from "./runtime-usage";
import { TOKEN_INPUT_METRIC, TOKEN_OUTPUT_METRIC } from "./agent-token-usage";
import { z } from "zod";

export const TREND_RANGES = {
  "1h": 3_600_000,
  "24h": 86_400_000,
  "7d": 7 * 86_400_000,
  "30d": 30 * 86_400_000,
};
export type TrendRange = keyof typeof TREND_RANGES;
export type TrendInterval = "5m" | "1h" | "1d";
export const INTERVAL_MS: Record<TrendInterval, number> = {
  "5m": 300_000,
  "1h": 3_600_000,
  "1d": 86_400_000,
};
export type TokenPoint = { timestamp: string; value: number };
export type TrendBucket = {
  timestamp: string;
  members: number | null;
  joined: number | null;
  /** Current agents created before the bucket ends; deleted agents are absent from the source. */
  agents: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
};
export type UsageTrends = {
  start: string;
  end: string;
  interval: TrendInterval;
  members: { total: number; joined: number; previousJoined: number } | null;
  tokensStatus: "complete" | "asleep" | "unavailable";
  buckets: TrendBucket[];
};

export function trendWindow(range: TrendRange, now = Date.now()): DateWindow {
  return {
    start: new Date(now - TREND_RANGES[range]).toISOString(),
    end: new Date(now).toISOString(),
  };
}

export function trendInterval(
  range: TrendRange,
  daily: DailyUsageRow[],
): TrendInterval {
  // Archived usage has day precision. Never spread it into invented hourly values.
  return range === "7d" || range === "30d" || daily.length > 0
    ? "1d"
    : range === "1h"
      ? "5m"
      : "1h";
}

export function buildTrendBuckets({
  window,
  interval,
  members,
  agents,
  daily,
  input,
  output,
  missingFrom,
}: {
  window: DateWindow;
  interval: TrendInterval;
  members: { created_at: string }[] | null;
  agents: { created_at: string }[] | null;
  daily: DailyUsageRow[];
  input: TokenPoint[];
  output: TokenPoint[];
  /** Null means all token queries succeeded; otherwise buckets overlapping this time are unknown. */
  missingFrom: string | null;
}): TrendBucket[] {
  const step = INTERVAL_MS[interval];
  const start = Date.parse(window.start);
  const end = Date.parse(window.end);
  const first = Math.floor(start / step) * step;
  const buckets: TrendBucket[] = [];
  for (let time = first; time < end; time += step) {
    const unknown =
      missingFrom !== null && time + step > Date.parse(missingFrom);
    buckets.push({
      timestamp: new Date(time).toISOString(),
      members: members ? 0 : null,
      joined: members ? 0 : null,
      agents: agents ? 0 : null,
      inputTokens: unknown ? null : 0,
      outputTokens: unknown ? null : 0,
    });
  }
  const at = (time: number) => buckets[Math.floor((time - first) / step)];
  for (const [points, field] of [
    [input, "inputTokens"],
    [output, "outputTokens"],
  ] as const) {
    for (const point of points) {
      const bucket = at(Date.parse(point.timestamp));
      if (bucket && bucket[field] !== null) bucket[field] += point.value;
    }
  }
  for (const row of daily) {
    const bucket = at(Date.parse(`${row.day}T00:00:00Z`));
    if (!bucket) continue;
    if (bucket.inputTokens !== null)
      bucket.inputTokens += Number(row.input_tokens);
    if (bucket.outputTokens !== null)
      bucket.outputTokens += Number(row.output_tokens);
  }
  if (members) {
    runningCounts(members, buckets, step, start, end).forEach((count, i) => {
      buckets[i].members = count.total;
      buckets[i].joined = count.added;
    });
  }
  if (agents) {
    runningCounts(agents, buckets, step, start, end).forEach((count, i) => {
      buckets[i].agents = count.total;
    });
  }
  return buckets;
}

/** Rows created before each bucket ends (capped at the window end), and those added inside it. */
function runningCounts(
  rows: { created_at: string }[],
  buckets: TrendBucket[],
  step: number,
  start: number,
  end: number,
) {
  const dates = rows.map((r) => Date.parse(r.created_at)).sort((a, b) => a - b);
  let index = 0;
  return buckets.map((bucket) => {
    const time = Date.parse(bucket.timestamp);
    const until = Math.min(time + step, end);
    let added = 0;
    while (index < dates.length && dates[index] < until) {
      if (dates[index] >= Math.max(time, start)) added += 1;
      index += 1;
    }
    return { total: index, added };
  });
}

export function memberSummary(
  members: { created_at: string }[],
  window: DateWindow,
) {
  const start = Date.parse(window.start),
    end = Date.parse(window.end);
  const previousStart = start - (end - start);
  const dates = members.map((m) => Date.parse(m.created_at));
  return {
    total: dates.filter((date) => date < end).length,
    joined: dates.filter((date) => date >= start && date < end).length,
    previousJoined: dates.filter(
      (date) => date >= previousStart && date < start,
    ).length,
  };
}

const seriesSchema = z.object({
  series: z.array(
    z.object({
      points: z.array(
        z.object({
          timestamp: z
            .string()
            .refine((value) => Number.isFinite(Date.parse(value))),
          value: z.number().finite().nonnegative(),
        }),
      ),
    }),
  ),
});

export async function loadTokenSeries(
  fetchRuntime: RuntimeFetch,
  window: DateWindow,
  interval: TrendInterval,
) {
  const load = async (name: string) => {
    const response = await fetchRuntime(
      "/api/observability/metrics/timeseries",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: [name],
          aggregation: "sum",
          interval,
          filters: {
            timestamp: {
              start: window.start,
              end: window.end,
              endExclusive: true,
            },
          },
        }),
      },
    );
    return seriesSchema
      .parse(await response.json())
      .series.flatMap((series) => series.points);
  };
  const [input, output] = await Promise.all([
    load(TOKEN_INPUT_METRIC),
    load(TOKEN_OUTPUT_METRIC),
  ]);
  return { input, output };
}
