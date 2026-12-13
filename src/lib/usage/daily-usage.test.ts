import assert from "node:assert/strict";
import test from "node:test";

import {
  dailyUsageRows,
  dayWindow,
  maxMergeDailyUsage,
  mergeTokenUsage,
  mergeTraceGroups,
  runtimeWindowAfter,
  sumDailyUsage,
  windowUsesRollups,
  type DailyUsageRow,
} from "./daily-usage";

const week = { start: "2026-10-12T13:00:00.000Z", end: "2026-10-19T13:00:00.000Z" };

function row(day: string, slug: string, extra: Partial<DailyUsageRow> = {}): DailyUsageRow {
  return {
    day,
    agent_slug: slug,
    source: "hot",
    input_tokens: 100,
    output_tokens: 10,
    runs: 2,
    error_runs: 0,
    ...extra,
  };
}

test("the runtime is asked only for days after the newest hot rollup", () => {
  assert.equal(runtimeWindowAfter(week, null), week);
  assert.deepEqual(runtimeWindowAfter(week, "2026-10-14"), {
    start: "2026-10-15T00:00:00.000Z",
    end: week.end,
  });
  // A rollup older than the window leaves the window alone.
  assert.equal(runtimeWindowAfter(week, "2026-10-01"), week);
  // Rollups covering the whole window leave nothing for the runtime.
  assert.equal(runtimeWindowAfter(week, "2026-10-19"), null);
});

test("a window shorter than a day leaves rollups out", () => {
  assert.equal(windowUsesRollups(week), true);
  assert.equal(
    windowUsesRollups({ start: "2026-10-18T13:00:00.000Z", end: "2026-10-19T13:00:00.000Z" }),
    true,
  );
  // An hour across UTC midnight would otherwise count both days whole.
  assert.equal(
    windowUsesRollups({ start: "2026-10-18T23:30:00.000Z", end: "2026-10-19T00:30:00.000Z" }),
    false,
  );
});

test("rollups are summed per agent over the window's UTC days", () => {
  const rows = [
    row("2026-10-11", "a"), // before the window's first day
    row("2026-10-12", "a"), // the window's first day counts whole
    row("2026-10-13", "a", { runs: 3, error_runs: 1 }),
    row("2026-10-13", "", { input_tokens: 5, output_tokens: 0, runs: 0 }),
    row("2026-10-14", "b", { source: "recovered" }),
  ];
  const sums = sumDailyUsage(rows, week);
  assert.deepEqual(
    sums.find((a) => a.slug === "a"),
    { slug: "a", inputTokens: 200, outputTokens: 20, runs: 5, errorRuns: 1 },
  );
  assert.equal(sums.find((a) => a.slug === null)?.inputTokens, 5);
  assert.equal(sums.find((a) => a.slug === "b")?.runs, 2);
  assert.equal(sums.length, 3);
});

test("token and trace merges add rollups onto the runtime's numbers", () => {
  const tokens = mergeTokenUsage(
    [{ slug: "a", inputTokens: 1000, outputTokens: 100, totalTokens: 1100, estimatedCost: 1, costUnit: "usd" }],
    [
      { slug: "a", inputTokens: 50, outputTokens: 5, runs: 1, errorRuns: 0 },
      { slug: "b", inputTokens: 5000, outputTokens: 1, runs: 4, errorRuns: 1 },
      { slug: "c", inputTokens: 0, outputTokens: 0, runs: 3, errorRuns: 0 },
    ],
  );
  assert.deepEqual(tokens.map((a) => [a.slug, a.totalTokens]), [["b", 5001], ["a", 1155]]);
  assert.equal(tokens.find((a) => a.slug === "a")?.estimatedCost, 1);

  const groups = mergeTraceGroups(
    [{ slug: "a", name: "Agent A", completed: 2, errors: 1, running: 1, total: 4 }],
    [
      { slug: "a", inputTokens: 0, outputTokens: 0, runs: 3, errorRuns: 1 },
      { slug: "c", inputTokens: 0, outputTokens: 0, runs: 2, errorRuns: 0 },
    ],
  );
  assert.deepEqual(groups.find((g) => g.slug === "a"), {
    slug: "a", name: "Agent A", completed: 4, errors: 2, running: 1, total: 7,
  });
  assert.equal(groups.find((g) => g.slug === "c")?.total, 2);
});

test("one day's rows join tokens and runs by slug, unattributed as ''", () => {
  const rows = dailyUsageRows(
    "2026-10-14",
    "hot",
    [
      { slug: "a", inputTokens: 10, outputTokens: 1, totalTokens: 11, estimatedCost: null, costUnit: null },
      { slug: null, inputTokens: 7, outputTokens: 0, totalTokens: 7, estimatedCost: null, costUnit: null },
    ],
    [
      { slug: "a", name: "A", completed: 1, errors: 1, running: 0, total: 2 },
      { slug: "b", name: "B", completed: 1, errors: 0, running: 0, total: 1 },
    ],
  );
  assert.deepEqual(rows.find((r) => r.agent_slug === "a"), {
    day: "2026-10-14", agent_slug: "a", source: "hot",
    input_tokens: 10, output_tokens: 1, runs: 2, error_runs: 1,
  });
  assert.equal(rows.find((r) => r.agent_slug === "")?.input_tokens, 7);
  assert.equal(rows.find((r) => r.agent_slug === "b")?.runs, 1);
  assert.deepEqual(dayWindow("2026-10-14"), {
    start: "2026-10-14T00:00:00.000Z",
    end: "2026-10-14T23:59:59.999Z",
  });
});

test("re-rolling a half-exported day never lowers what was recorded", () => {
  // First pass recorded the whole day; the spans export then deleted its
  // spans before the metrics export failed, so the retry sees runs = 0.
  const merged = maxMergeDailyUsage(
    [row("2026-10-14", "a", { runs: 5, input_tokens: 900 })],
    [
      row("2026-10-14", "a", { runs: 0, input_tokens: 900 }),
      row("2026-10-14", "new", { runs: 1 }),
    ],
  );
  assert.equal(merged.find((r) => r.agent_slug === "a")?.runs, 5);
  assert.equal(merged.find((r) => r.agent_slug === "new")?.runs, 1);
});
