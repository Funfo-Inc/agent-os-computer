import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { DuckDBConnection } from "@mastra/duckdb";

import { exportAgentRuns } from "./observability-export.js";

/**
 * Real DuckDB, both lanes: seed span_events + metric_events, export from the
 * hot tables, then COPY the same rows to Parquet and export from those files
 * through the archive path. The two must agree — that equivalence is the
 * whole point of sharing one SQL shape between the hot and cold stores.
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
  userId VARCHAR,
  resourceId VARCHAR,
  sessionId VARCHAR,
  threadId VARCHAR,
  requestContext JSON,
  name VARCHAR,
  spanType VARCHAR,
  endedAt TIMESTAMP,
  metadata JSON,
  input JSON,
  output JSON,
  error JSON
)`;

const METRIC_EVENTS_DDL = `
CREATE TABLE IF NOT EXISTS metric_events (
  timestamp TIMESTAMP NOT NULL,
  metricId VARCHAR NOT NULL PRIMARY KEY,
  traceId VARCHAR,
  spanId VARCHAR,
  entityId VARCHAR,
  entityName VARCHAR,
  name VARCHAR NOT NULL,
  value DOUBLE NOT NULL,
  estimatedCost DOUBLE,
  costUnit VARCHAR
)`;

let db: DuckDBConnection;
let dir: string;
let originalFetch: typeof globalThis.fetch;

/** Serve file:// GETs so the presigned-partition plumbing works offline. */
function stubFetch() {
  originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    const u = String(url);
    if (!u.startsWith("file://")) return originalFetch(url as string, init);
    const bytes = await readFile(u.slice("file://".length));
    return new Response(new Uint8Array(bytes), { status: 200 });
  }) as typeof globalThis.fetch;
}

/** Inline literals rather than bound params: DuckDB rejects NULL for ANY-typed ones. */
const v = (value: unknown) => DuckDBConnection.sqlValue(value);

/** One run = a start event plus an end event, the way the exporter writes them. */
async function seedRun(input: {
  traceId: string;
  entityId?: string;
  entityName: string;
  start: string;
  end?: string;
  error?: string;
  prompt?: string;
  sessionId?: string;
}): Promise<void> {
  const spanId = `${input.traceId}-root`;
  await db.execute(
    `INSERT INTO span_events
       (eventType, timestamp, traceId, spanId, parentSpanId, entityType, entityId, entityName,
        sessionId, name, spanType, input)
     VALUES ('start', TIMESTAMP '${input.start}', ${v(input.traceId)}, ${v(spanId)}, NULL, 'agent',
             ${v(input.entityId ?? null)}, ${v(input.entityName)}, ${v(input.sessionId ?? null)},
             'agent run', 'agent_run',
             ${v(JSON.stringify([{ role: "user", content: input.prompt ?? "hello" }]))})`,
  );
  if (input.end) {
    await db.execute(
      `INSERT INTO span_events
         (eventType, timestamp, traceId, spanId, parentSpanId, entityType, entityId, entityName,
          name, spanType, endedAt, output, error)
       VALUES ('end', TIMESTAMP '${input.end}', ${v(input.traceId)}, ${v(spanId)}, NULL, 'agent',
               ${v(input.entityId ?? null)}, ${v(input.entityName)}, 'agent run', 'agent_run',
               TIMESTAMP '${input.end}', ${v(JSON.stringify({ text: "done" }))},
               ${v(input.error ?? null)})`,
    );
  }
  // A child model span, so the root pre-filter has something to exclude.
  await db.execute(
    `INSERT INTO span_events
       (eventType, timestamp, traceId, spanId, parentSpanId, entityType, entityId, entityName, name, spanType)
     VALUES ('start', TIMESTAMP '${input.start}', ${v(input.traceId)}, ${v(`${input.traceId}-child`)},
             ${v(spanId)}, 'llm', 'gpt', 'gpt', 'model call', 'model_generation')`,
  );
}

async function seedTokens(traceId: string, inputTokens: number, outputTokens: number): Promise<void> {
  await db.execute(
    `INSERT INTO metric_events (timestamp, metricId, traceId, name, value, estimatedCost, costUnit)
     VALUES (TIMESTAMP '2026-06-01 10:00:00', ${v(`${traceId}-in`)}, ${v(traceId)},
             'mastra_model_total_input_tokens', ${inputTokens}, 0.01, 'USD'),
            (TIMESTAMP '2026-06-01 10:00:00', ${v(`${traceId}-out`)}, ${v(traceId)},
             'mastra_model_total_output_tokens', ${outputTokens}, 0.02, 'USD')`,
  );
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "obs-export-test-"));
  db = new DuckDBConnection({ path: ":memory:" });
  await db.execute(SPAN_EVENTS_DDL);
  await db.execute(METRIC_EVENTS_DDL);
  stubFetch();

  await seedRun({
    traceId: "t1",
    entityId: "pm",
    entityName: "Project Manager",
    start: "2026-06-01 10:00:00",
    end: "2026-06-01 10:00:30",
    prompt: "draft the update",
    sessionId: "sess-1",
  });
  await seedRun({
    traceId: "t2",
    entityId: "pm",
    entityName: "Project Manager",
    start: "2026-06-02 11:00:00",
    end: "2026-06-02 11:00:05",
    error: JSON.stringify({ message: "boom" }),
  });
  // Still running: start event only.
  await seedRun({
    traceId: "t3",
    entityId: "pm",
    entityName: "Project Manager",
    start: "2026-06-03 09:00:00",
  });
  // A different agent, and one outside the window — both must stay out.
  await seedRun({
    traceId: "t4",
    entityId: "researcher",
    entityName: "Researcher",
    start: "2026-06-02 12:00:00",
    end: "2026-06-02 12:00:10",
  });
  await seedRun({
    traceId: "t5",
    entityId: "pm",
    entityName: "Project Manager",
    start: "2026-05-01 09:00:00",
    end: "2026-05-01 09:00:10",
  });
  await seedTokens("t1", 1200, 340);
});

afterEach(async () => {
  globalThis.fetch = originalFetch;
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

const WINDOW = { start: "2026-06-01T00:00:00Z", end: "2026-06-30T23:59:59Z" };

describe("exportAgentRuns (hot store)", () => {
  it("returns one row per run of one agent, in the window, chronologically", async () => {
    const { rows, truncated } = await exportAgentRuns(db, {
      source: "hot",
      entityId: "pm",
      entityName: "Project Manager",
      ...WINDOW,
    });
    assert.equal(truncated, false);
    assert.deepEqual(
      rows.map((r) => r.traceId),
      ["t1", "t2", "t3"],
    );
    // Child spans never become rows.
    assert.ok(rows.every((r) => r.spanId.endsWith("-root")));
  });

  it("computes the status tri-state and carries the session id", async () => {
    const { rows } = await exportAgentRuns(db, {
      source: "hot",
      entityId: "pm",
      ...WINDOW,
    });
    assert.deepEqual(
      rows.map((r) => r.status),
      ["success", "error", "running"],
    );
    assert.equal(rows[0]?.sessionId, "sess-1");
    assert.equal(rows[1]?.endedAt, "2026-06-02T11:00:05.000Z");
    assert.equal(rows[2]?.endedAt, null);
  });

  it("joins per-run token and cost totals", async () => {
    const { rows } = await exportAgentRuns(db, {
      source: "hot",
      entityId: "pm",
      ...WINDOW,
    });
    assert.equal(rows[0]?.inputTokens, 1200);
    assert.equal(rows[0]?.outputTokens, 340);
    assert.equal(rows[0]?.costUnit, "USD");
    // A run with no metric rows reports null, not zero — "unknown" and "free"
    // are different answers on an invoice.
    assert.equal(rows[1]?.inputTokens, null);
  });

  it("filters by status", async () => {
    const errored = await exportAgentRuns(db, {
      source: "hot",
      entityId: "pm",
      status: "error",
      ...WINDOW,
    });
    assert.deepEqual(
      errored.rows.map((r) => r.traceId),
      ["t2"],
    );
    const running = await exportAgentRuns(db, {
      source: "hot",
      entityId: "pm",
      status: "running",
      ...WINDOW,
    });
    assert.deepEqual(
      running.rows.map((r) => r.traceId),
      ["t3"],
    );
  });

  it("matches on the display name when the span carries no entity id", async () => {
    await seedRun({
      traceId: "legacy",
      entityName: "Project Manager",
      start: "2026-06-04 08:00:00",
      end: "2026-06-04 08:00:01",
    });
    const { rows } = await exportAgentRuns(db, {
      source: "hot",
      entityId: "pm",
      entityName: "Project Manager",
      ...WINDOW,
    });
    assert.ok(rows.some((r) => r.traceId === "legacy"));
  });

  it("reports truncation when the row ceiling cuts the result short", async () => {
    const { rows, truncated } = await exportAgentRuns(db, {
      source: "hot",
      entityId: "pm",
      limit: 2,
      ...WINDOW,
    });
    assert.equal(rows.length, 2);
    assert.equal(truncated, true);
  });
});

describe("exportAgentRuns (archive)", () => {
  it("reconstructs the same rows from Parquet partitions", async () => {
    const spanFile = join(dir, "spans.parquet");
    const metricFile = join(dir, "metrics.parquet");
    await db.execute(`COPY (SELECT * FROM span_events) TO '${spanFile}' (FORMAT parquet)`);
    await db.execute(`COPY (SELECT * FROM metric_events) TO '${metricFile}' (FORMAT parquet)`);

    const hot = await exportAgentRuns(db, { source: "hot", entityId: "pm", ...WINDOW });
    const archived = await exportAgentRuns(db, {
      source: "archive",
      spanUrls: [`file://${spanFile}`],
      metricUrls: [`file://${metricFile}`],
      entityId: "pm",
      ...WINDOW,
    });
    assert.deepEqual(archived.rows, hot.rows);
  });

  it("returns nothing when the range has no span partitions", async () => {
    const { rows, truncated } = await exportAgentRuns(db, {
      source: "archive",
      spanUrls: [],
      metricUrls: [],
      entityId: "pm",
      ...WINDOW,
    });
    assert.deepEqual(rows, []);
    assert.equal(truncated, false);
  });

  it("still exports runs when the range has spans but no metrics partitions", async () => {
    const spanFile = join(dir, "spans-only.parquet");
    await db.execute(`COPY (SELECT * FROM span_events) TO '${spanFile}' (FORMAT parquet)`);
    const { rows } = await exportAgentRuns(db, {
      source: "archive",
      spanUrls: [`file://${spanFile}`],
      metricUrls: [],
      entityId: "pm",
      ...WINDOW,
    });
    assert.deepEqual(
      rows.map((r) => r.traceId),
      ["t1", "t2", "t3"],
    );
    assert.equal(rows[0]?.inputTokens, null);
  });
});
