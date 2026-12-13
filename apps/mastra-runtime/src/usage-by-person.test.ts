import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { DuckDBConnection } from "@mastra/duckdb";

import {
  foldUsageByPerson,
  labelPeople,
  laneOf,
  loadRunUsageGroups,
  type RunUsageGroup,
} from "./usage-by-person.js";

/**
 * Real DuckDB, seeded the way the exporter writes runs: a start + end event
 * per root span, the run's requestContext on both, a child model span, and
 * token metrics keyed by trace. The fold is then checked on the SQL's output
 * rather than on hand-built groups, so the lane markers are exercised end to
 * end.
 */

const SPAN_EVENTS_DDL = `
CREATE TABLE IF NOT EXISTS span_events (
  eventType VARCHAR NOT NULL,
  timestamp TIMESTAMP NOT NULL,
  traceId VARCHAR NOT NULL,
  spanId VARCHAR NOT NULL,
  parentSpanId VARCHAR,
  entityType VARCHAR,
  entityId VARCHAR,
  entityName VARCHAR,
  requestContext JSON,
  name VARCHAR,
  spanType VARCHAR,
  endedAt TIMESTAMP,
  error JSON
)`;

const METRIC_EVENTS_DDL = `
CREATE TABLE IF NOT EXISTS metric_events (
  timestamp TIMESTAMP NOT NULL,
  metricId VARCHAR NOT NULL PRIMARY KEY,
  traceId VARCHAR,
  name VARCHAR NOT NULL,
  value DOUBLE NOT NULL
)`;

const ALICE = "11111111-1111-1111-1111-111111111111";
const BOB = "22222222-2222-2222-2222-222222222222";
const WINDOW = { start: "2026-06-01T00:00:00Z", end: "2026-06-30T23:59:59Z" };

let db: DuckDBConnection;

/** Inline literals rather than bound params: DuckDB rejects NULL for ANY-typed ones. */
const v = (value: unknown) => DuckDBConnection.sqlValue(value);

async function seedRun(input: {
  traceId: string;
  agent: string;
  context?: Record<string, unknown>;
  start?: string;
  /** Defaults to `start` (a zero-length run); null leaves the run still going. */
  end?: string | null;
  error?: boolean;
  tokens?: [number, number];
}): Promise<void> {
  const spanId = `${input.traceId}-root`;
  const start = input.start ?? "2026-06-10 09:00:00";
  const end = input.end === undefined ? start : input.end;
  const context = input.context ? v(JSON.stringify(input.context)) : "NULL";
  const events = end === null ? (["start"] as const) : (["start", "end"] as const);
  for (const eventType of events) {
    const at = eventType === "end" ? end! : start;
    await db.execute(
      `INSERT INTO span_events
         (eventType, timestamp, traceId, spanId, parentSpanId, entityType, entityId, entityName,
          requestContext, name, spanType, endedAt, error)
       VALUES (${v(eventType)}, TIMESTAMP '${at}', ${v(input.traceId)}, ${v(spanId)}, NULL,
               'agent', ${v(input.agent)}, ${v(`Agent ${input.agent}`)}, ${context},
               'agent run', 'agent_run',
               ${eventType === "end" ? `TIMESTAMP '${at}'` : "NULL"},
               ${eventType === "end" && input.error ? v(JSON.stringify({ message: "boom" })) : "NULL"})`,
    );
  }
  // A child model span carrying the same context: it must never count as a run.
  await db.execute(
    `INSERT INTO span_events
       (eventType, timestamp, traceId, spanId, parentSpanId, entityType, entityId, entityName,
        requestContext, name, spanType)
     VALUES ('start', TIMESTAMP '${start}', ${v(input.traceId)}, ${v(`${input.traceId}-child`)},
             ${v(spanId)}, 'llm', 'gpt', 'gpt', ${context}, 'model call', 'model_generation')`,
  );
  if (input.tokens) {
    const [inTok, outTok] = input.tokens;
    await db.execute(
      `INSERT INTO metric_events (timestamp, metricId, traceId, name, value)
       VALUES (TIMESTAMP '${start}', ${v(`${input.traceId}-in`)}, ${v(input.traceId)},
               'mastra_model_total_input_tokens', ${inTok}),
              (TIMESTAMP '${start}', ${v(`${input.traceId}-out`)}, ${v(input.traceId)},
               'mastra_model_total_output_tokens', ${outTok}),
              (TIMESTAMP '${start}', ${v(`${input.traceId}-other`)}, ${v(input.traceId)},
               'mastra_model_duration_ms', 99999)`,
    );
  }
}

beforeEach(async () => {
  db = new DuckDBConnection({ path: ":memory:" });
  await db.execute(SPAN_EVENTS_DDL);
  await db.execute(METRIC_EVENTS_DDL);

  const webContext = {
    tenant_id: "t",
    user_id: ALICE,
    session_id: "sess-web",
    caller_name: "Alice",
    attachments: [{ drive_object_id: "d1", filename: "a.pdf" }],
  };
  await seedRun({ traceId: "web-1", agent: "pm", context: webContext, tokens: [1000, 200] });
  await seedRun({ traceId: "web-2", agent: "pm", context: webContext, error: true, tokens: [100, 0] });
  await seedRun({
    traceId: "task-1",
    agent: "researcher",
    context: {
      user_id: ALICE,
      session_id: "sess-task",
      background_run_id: "run-1",
      trigger_kind: "task_ticket",
    },
    tokens: [500, 100],
  });
  await seedRun({
    traceId: "dispatch-1",
    agent: "researcher",
    context: { user_id: BOB, session_id: "sess-bob", trigger_kind: "agent_dispatch" },
    tokens: [300, 50],
  });
  await seedRun({
    traceId: "assess-1",
    agent: "pm",
    context: { user_id: ALICE, session_id: "sess-assess", assessment_mode: true },
    tokens: [40, 10],
  });
  await seedRun({
    traceId: "lark-1",
    agent: "pm",
    context: { channel: { platform: "lark", isDM: true, userName: "Yamada" } },
    tokens: [50, 10],
  });
  // The adapter's fallback when it cannot resolve a name: a raw open id.
  await seedRun({
    traceId: "lark-2",
    agent: "pm",
    context: { channel: { platform: "lark", isDM: false, userName: "ou_abc123" } },
  });
  // No context at all (system lane), and a blank user id (treated as absent).
  await seedRun({ traceId: "system-1", agent: "pm", tokens: [5, 5] });
  await seedRun({
    traceId: "blank-1",
    agent: "pm",
    context: { user_id: "  ", session_id: "sess-x" },
  });
  // Outside the window — must stay out.
  await seedRun({
    traceId: "old-1",
    agent: "pm",
    context: webContext,
    start: "2026-05-01 09:00:00",
    tokens: [9999, 9999],
  });
});

afterEach(async () => {
  await db.close();
});

async function report() {
  const groups = await loadRunUsageGroups(db, WINDOW);
  return foldUsageByPerson(groups, [
    { slug: "pm", name: "Agent pm" },
    { slug: "researcher", name: "Agent researcher" },
  ]);
}

describe("loadRunUsageGroups", () => {
  it("counts each root run once, in the window, with its trace's token metrics", async () => {
    const groups = await loadRunUsageGroups(db, WINDOW);
    const runs = groups.reduce((sum, g) => sum + g.runs, 0);
    assert.equal(runs, 9, "9 root runs in the window; child spans and the May run excluded");
    const input = groups.reduce((sum, g) => sum + g.inputTokens, 0);
    const output = groups.reduce((sum, g) => sum + g.outputTokens, 0);
    assert.equal(input, 1000 + 100 + 500 + 300 + 40 + 50 + 5);
    assert.equal(output, 200 + 0 + 100 + 50 + 10 + 10 + 5);
  });

  it("carries run status, durations, and the latest start for the per-agent stats", async () => {
    const bobContext = { user_id: BOB, session_id: "sess-bob-web" };
    await seedRun({
      traceId: "long-1",
      agent: "writer",
      context: bobContext,
      start: "2026-06-12 10:00:00",
      end: "2026-06-12 10:00:30",
    });
    await seedRun({
      traceId: "live-1",
      agent: "writer",
      context: bobContext,
      start: "2026-06-12 11:00:00",
      end: null,
    });
    const groups = await loadRunUsageGroups(db, WINDOW);
    const writer = groups.find((g) => g.agentId === "writer");
    assert.ok(writer);
    assert.equal(writer.runs, 2);
    assert.equal(writer.running, 1, "a start with no end is still running");
    assert.equal(writer.errored, 0);
    assert.equal(writer.durationRuns, 1, "only the ended run has a duration");
    assert.equal(writer.durationMsTotal, 30_000);
    assert.equal(writer.lastRunAt, Date.parse("2026-06-12T11:00:00Z"));
  });

  it("keeps presence-only markers as booleans so runs group together", async () => {
    const groups = await loadRunUsageGroups(db, WINDOW);
    const web = groups.find((g) => g.userId === ALICE && g.agentId === "pm" && !g.assessment);
    assert.ok(web);
    assert.equal(web.runs, 2);
    assert.equal(web.errored, 1);
    assert.equal(web.hasSessionId, true);
    assert.equal(web.hasBackgroundRunId, false);
    const blank = groups.find((g) => g.agentId === "pm" && g.hasSessionId && !g.userId);
    assert.ok(blank, "a blank user_id reads as absent");
  });
});

describe("foldUsageByPerson", () => {
  it("splits the agent computer's runs into web, background, and channel", async () => {
    const { byLane } = await report();
    assert.equal(byLane.web.runs, 2);
    assert.equal(byLane.web.errored, 1);
    assert.equal(byLane.web.totalTokens, 1300);
    // task + dispatch + assessment + system + blank user.
    assert.equal(byLane.background.runs, 5);
    assert.equal(byLane.background.totalTokens, 600 + 350 + 50 + 10);
    assert.deepEqual(
      Object.fromEntries(
        Object.entries(byLane.background.byTrigger).map(([k, t]) => [k, t.runs]),
      ),
      { task: 1, "agent-to-agent dispatch": 1, "agent assessment": 1, system: 2 },
    );
    assert.equal(byLane.channel.runs, 2);
    assert.equal(byLane.channel.totalTokens, 60);
  });

  it("credits each member with their web and background runs, per agent", async () => {
    const { byPerson } = await report();
    const alice = byPerson.find((p) => p.userId === ALICE);
    assert.ok(alice);
    assert.equal(alice.total.runs, 4);
    assert.equal(alice.total.totalTokens, 1300 + 600 + 50);
    assert.equal(alice.lanes.web?.runs, 2);
    assert.equal(alice.lanes.background?.runs, 2);
    assert.deepEqual(Object.keys(alice.lanes.background?.byTrigger ?? {}).sort(), [
      "agent assessment",
      "task",
    ]);
    assert.equal(alice.lanes.channel, undefined);
    // Agents sorted by tokens: pm (1300 web + 50 assessment) before researcher.
    assert.deepEqual(
      alice.agents.map((a) => [a.slug, a.total.runs]),
      [
        ["pm", 3],
        ["researcher", 1],
      ],
    );
    assert.equal(alice.agents[0]!.lanes.web?.runs, 2);
    assert.equal(alice.agents[0]!.lanes.background?.runs, 1);

    const bob = byPerson.find((p) => p.userId === BOB);
    assert.equal(bob?.lanes.background?.byTrigger["agent-to-agent dispatch"]?.runs, 1);
    assert.equal(bob?.lanes.web, undefined);
  });

  it("credits channel runs to the sender, and runs with no person to one bucket", async () => {
    const { byPerson } = await report();
    const yamada = byPerson.find((p) => p.sender?.name === "Yamada");
    assert.deepEqual(yamada?.sender, { platform: "lark", name: "Yamada" });
    assert.equal(yamada?.userId, null);
    assert.equal(yamada?.lanes.channel?.runs, 1);
    // An opaque open id is not a name.
    const unnamed = byPerson.find((p) => p.sender && p.sender.name === null);
    assert.equal(unnamed?.lanes.channel?.runs, 1);
    const nobody = byPerson.filter((p) => !p.userId && !p.sender);
    assert.equal(nobody.length, 1);
    assert.equal(nobody[0]!.total.runs, 2);
    // Sorted by tokens: Alice first.
    assert.equal(byPerson[0]!.userId, ALICE);
  });
});

describe("laneOf", () => {
  const base: RunUsageGroup = {
    agentId: "pm",
    agentName: "PM",
    userId: ALICE,
    triggerKind: null,
    hasBackgroundRunId: false,
    hasSessionId: true,
    channelPlatform: null,
    channelUserName: null,
    assessment: false,
    runs: 1,
    errored: 0,
    running: 0,
    durationMsTotal: 0,
    durationRuns: 0,
    lastRunAt: null,
    inputTokens: 0,
    outputTokens: 0,
  };

  it("follows readRunSurface's markers", () => {
    assert.equal(laneOf(base), "web");
    assert.equal(laneOf({ ...base, hasBackgroundRunId: true }), "background");
    assert.equal(laneOf({ ...base, triggerKind: "feed_channel" }), "background");
    assert.equal(laneOf({ ...base, hasSessionId: false }), "background");
    assert.equal(laneOf({ ...base, assessment: true }), "background");
    assert.equal(laneOf({ ...base, channelPlatform: "line" }), "channel");
  });
});

describe("labelPeople", () => {
  it("names members, former members, senders, and the no-person bucket", async () => {
    const { byPerson } = await report();
    const labeled = labelPeople(byPerson, [
      { userId: ALICE, name: "Alice Tanaka", role: "owner" },
    ]);
    const byLabel = new Map(labeled.map((p) => [p.person, p]));
    assert.equal(byLabel.get("Alice Tanaka")?.role, "owner");
    assert.equal(byLabel.get("Alice Tanaka")?.isMember, true);
    assert.equal(byLabel.get("former member (22222222)")?.isMember, false);
    assert.ok(byLabel.has("Lark sender: Yamada"));
    assert.ok(byLabel.has("Lark sender: name unknown"));
    assert.ok(byLabel.has("no person (automated runs)"));
  });

  it("falls back to short ids when the roster is unavailable", async () => {
    const { byPerson } = await report();
    const labeled = labelPeople(byPerson, null);
    const alice = labeled.find((p) => p.userId === ALICE);
    assert.equal(alice?.person, "user 11111111");
    assert.equal(alice?.isMember, null);
  });
});
