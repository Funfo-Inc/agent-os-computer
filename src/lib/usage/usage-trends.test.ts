import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildTrendBuckets,
  loadTokenSeries,
  memberSummary,
  trendInterval,
  trendWindow,
} from "./usage-trends";
import { runtimeWindowAfter, type DailyUsageRow } from "./daily-usage";

const window = {
  start: "2026-10-27T12:00:00.000Z",
  end: "2026-10-29T12:00:00.000Z",
};
const row: DailyUsageRow = {
  day: "2026-10-27",
  agent_slug: "agent",
  source: "hot",
  input_tokens: 100,
  output_tokens: 20,
  runs: 1,
  error_runs: 0,
};
const base = {
  window,
  interval: "1d" as const,
  members: [],
  agents: [],
  daily: [],
  input: [],
  output: [],
  missingFrom: null,
};

test("member growth includes the baseline and puts joins on half-open boundaries", () => {
  const members = [
    "2026-10-01T00:00:00Z",
    "2026-10-27T11:00:00Z",
    "2026-10-27T12:00:00Z",
    "2026-10-28T00:00:00Z",
    window.end,
  ].map((created_at) => ({ created_at }));
  const buckets = buildTrendBuckets({ ...base, members });
  assert.deepEqual(
    buckets.map((b) => [b.members, b.joined]),
    [
      [3, 1],
      [4, 1],
      [4, 0],
    ],
  );
  assert.deepEqual(memberSummary(members, window), {
    total: 4,
    joined: 2,
    previousJoined: 1,
  });
});

test("agent counts run alongside members and fail independently", () => {
  const agents = [
    "2026-09-01T00:00:00Z",
    "2026-09-02T00:00:00Z",
    "2026-10-28T09:00:00Z",
    window.end,
  ].map((created_at) => ({ created_at }));
  const buckets = buildTrendBuckets({ ...base, agents, members: null });
  assert.deepEqual(
    buckets.map((b) => b.agents),
    [2, 3, 3],
  );
  assert.ok(buckets.every((b) => b.members === null));
  const noAgents = buildTrendBuckets({ ...base, agents: null });
  assert.ok(noAgents.every((b) => b.agents === null && b.members === 0));
});

test("archived daily and live tokens sum once, with real empty intervals zero-filled", () => {
  const liveWindow = runtimeWindowAfter(window, row.day);
  assert.equal(liveWindow?.start, "2026-10-28T00:00:00.000Z");
  const buckets = buildTrendBuckets({
    ...base,
    daily: [row],
    input: [{ timestamp: "2026-10-28T00:00:00Z", value: 200 }],
    output: [{ timestamp: "2026-10-28T00:00:00Z", value: 30 }],
  });
  assert.deepEqual(
    buckets.map((b) => [b.inputTokens, b.outputTokens]),
    [
      [100, 20],
      [200, 30],
      [0, 0],
    ],
  );
});

test("sleep preserves archived history and marks live intervals unknown", () => {
  const buckets = buildTrendBuckets({
    ...base,
    daily: [row],
    missingFrom: "2026-10-28T00:00:00Z",
    members: null,
  });
  assert.deepEqual(
    buckets.map((b) => b.inputTokens),
    [100, null, null],
  );
  assert.ok(buckets.every((b) => b.members === null));
});

test("a partially unavailable day is unknown, even if a recovered rollup exists", () => {
  const buckets = buildTrendBuckets({
    ...base,
    daily: [{ ...row, source: "recovered" }],
    missingFrom: window.start,
  });
  assert.ok(buckets.every((b) => b.inputTokens === null));
});

test("range resolution honors daily history and has no extra endpoint bucket", () => {
  assert.equal(trendInterval("24h", [row]), "1d");
  assert.equal(trendInterval("24h", []), "1h");
  const hour = trendWindow("1h", Date.parse("2026-10-29T12:00:00Z"));
  assert.equal(
    buildTrendBuckets({ ...base, window: hour, interval: "5m" }).length,
    12,
  );
});

test("series loader uses two aggregated queries with exact filters and rejects malformed results", async () => {
  const calls: { name: string[]; interval: string; filters: unknown }[] = [];
  const result = await loadTokenSeries(
    async (path, init) => {
      assert.equal(path, "/api/observability/metrics/timeseries");
      calls.push(JSON.parse(String(init?.body)));
      return Response.json({
        series: [{ points: [{ timestamp: window.start, value: 42 }] }],
      });
    },
    window,
    "1d",
  );
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].filters, {
    timestamp: { ...window, endExclusive: true },
  });
  assert.equal(result.input[0].value, 42);
  assert.equal(result.output[0].value, 42);
  await assert.rejects(
    loadTokenSeries(async () => Response.json({}), window, "1d"),
  );
  await assert.rejects(
    loadTokenSeries(
      async () =>
        Response.json({
          series: [{ points: [{ timestamp: "bad", value: 1 }] }],
        }),
      window,
      "1d",
    ),
  );
});
