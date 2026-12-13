import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";

import { DuckDBConnection } from "@mastra/duckdb";

import {
  LIVE_LIST_INPUT_CAP,
  listLiveTraces,
  traceVolume,
} from "./observability-live-list.js";

/**
 * Real DuckDB against the live span_events shape. The decisive case: a span
 * whose input is far past the cap still lists (truncated), under a memory
 * limit small enough that the FULL-payload reconstruction could not hold a
 * page of such spans.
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
  isEvent BOOLEAN,
  endedAt TIMESTAMP,
  metadata JSON,
  input JSON,
  output JSON,
  error JSON
)`;

let db: DuckDBConnection;
let dir: string;

const v = (value: unknown) => DuckDBConnection.sqlValue(value);

async function seedRun(input: {
  traceId: string;
  entityName: string;
  entityId?: string | null;
  start: string;
  end?: string;
  error?: string;
  prompt?: unknown;
  sessionId?: string;
}): Promise<void> {
  const spanId = `${input.traceId}-root`;
  const entityId = input.entityId === undefined ? input.entityName.toLowerCase() : input.entityId;
  await db.execute(
    `INSERT INTO span_events
       (eventType, timestamp, traceId, spanId, parentSpanId, entityType, entityName, entityId,
        sessionId, name, spanType, input)
     VALUES ('start', TIMESTAMP '${input.start}', ${v(input.traceId)}, ${v(spanId)}, NULL,
             'agent', ${v(input.entityName)}, ${v(entityId)}, ${v(input.sessionId ?? null)},
             'agent run', 'agent_run', ${v(JSON.stringify(input.prompt ?? [{ role: "user", content: "hello" }]))})`,
  );
  if (input.end) {
    await db.execute(
      `INSERT INTO span_events
         (eventType, timestamp, traceId, spanId, parentSpanId, entityType, entityName, entityId,
          name, spanType, endedAt, error)
       VALUES ('end', TIMESTAMP '${input.end}', ${v(input.traceId)}, ${v(spanId)}, NULL,
               'agent', ${v(input.entityName)}, ${v(entityId)}, 'agent run', 'agent_run',
               TIMESTAMP '${input.end}', ${v(input.error ?? null)})`,
    );
  }
  // A child span the root prefilter must exclude.
  await db.execute(
    `INSERT INTO span_events
       (eventType, timestamp, traceId, spanId, parentSpanId, entityType, entityName, name, spanType)
     VALUES ('start', TIMESTAMP '${input.start}', ${v(input.traceId)}, ${v(`${input.traceId}-child`)},
             ${v(spanId)}, 'llm', 'gpt', 'model call', 'model_generation')`,
  );
}

const WINDOW = { start: "2026-08-18T00:00:00.000Z", end: "2026-08-18T23:59:59.000Z" };
const LIST_DEFAULTS = { ...WINDOW, page: 0, perPage: 25, direction: "DESC" as const };

describe("listLiveTraces", () => {
  before(async () => {
    dir = await mkdtemp(join(tmpdir(), "live-list-"));
    db = new DuckDBConnection({ path: join(dir, "test.duckdb") });
    await db.execute(SPAN_EVENTS_DDL);
  });
  after(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await db.execute("DELETE FROM span_events");
  });

  test("lists roots newest-first with status, entity, and parsed input", async () => {
    await seedRun({
      traceId: "t1",
      entityName: "Leader",
      start: "2026-08-18 09:00:00",
      end: "2026-08-18 09:00:05",
      prompt: [{ role: "user", content: "do the thing" }],
      sessionId: "sess-1",
    });
    await seedRun({
      traceId: "t2",
      entityName: "Worker",
      start: "2026-08-18 10:00:00",
      end: "2026-08-18 10:00:09",
      error: JSON.stringify({ message: "boom" }),
    });
    await seedRun({ traceId: "t3", entityName: "Worker", start: "2026-08-18 11:00:00" });

    const { spans, pagination } = await listLiveTraces(db, LIST_DEFAULTS);
    assert.equal(pagination.total, 3);
    assert.deepEqual(
      spans.map((s) => [s.traceId, s.status]),
      [
        ["t3", "running"],
        ["t2", "error"],
        ["t1", "success"],
      ],
    );
    const t1 = spans[2];
    assert.equal(t1?.entityName, "Leader");
    assert.equal(t1?.sessionId, "sess-1");
    assert.equal(t1?.startedAt, "2026-08-18T09:00:00.000Z");
    assert.equal(t1?.endedAt, "2026-08-18T09:00:05.000Z");
    // Input round-trips as JSON so the UI can find the user message.
    assert.deepEqual(t1?.input, [{ role: "user", content: "do the thing" }]);
  });

  test("a page of over-cap payloads lists where the stock reconstruction OOMs", async () => {
    // 24 spans × ~5 MB inputs. Under the budget below, holding the payloads
    // WHOLE per group (the stock listTraces shape — what the audit page used
    // to hit) exceeds the limit, while the capped reconstruction only ever
    // carries transient per-value spikes plus 64 KiB per group.
    const huge = "x".repeat(5 * 1024 * 1024);
    for (let i = 0; i < 24; i++) {
      const hh = String(Math.floor(i / 2) + 1).padStart(2, "0");
      const mm = i % 2 === 0 ? "00" : "30";
      await seedRun({
        traceId: `big${i}`,
        entityName: "OCR",
        start: `2026-08-18 ${hh}:${mm}:00`,
        end: `2026-08-18 ${hh}:${mm}:30`,
        prompt: { image: `${huge}-${i}` },
      });
    }
    // Flush the fresh inserts: production queries run against checkpointed
    // data, and dirty blocks are what a tight budget cannot evict.
    await db.execute("CHECKPOINT");
    try {
      // The production contract: at the fleet's 512 MiB floor — the budget
      // one computer's page could NOT list under with the stock shape — the
      // payload-free page + per-row previews list fine.
      await db.execute("SET memory_limit = '512MiB'");
      const { spans, pagination } = await listLiveTraces(db, LIST_DEFAULTS);
      assert.equal(pagination.total, 24);
      assert.equal(spans.length, 24);
      for (const span of spans) {
        const text = typeof span.input === "string" ? span.input : JSON.stringify(span.input);
        assert.ok(
          text.length <= LIVE_LIST_INPUT_CAP + 16,
          `input must be capped, got ${text.length}`,
        );
      }

      // The disease, pinned at a budget the fixed path clears with room to
      // spare (measured: the stock shape needs ~448 MiB for this data, the
      // fixed path lists at 192 MiB). If DuckDB ever handles this, the
      // rejection stops happening — the signal the workaround can be retired.
      await db.execute("SET memory_limit = '192MiB'");
      await assert.rejects(
        db.query(`
          SELECT traceId, spanId,
                 arg_max(input, timestamp) FILTER (WHERE input IS NOT NULL) AS input
          FROM span_events
          WHERE eventType = 'start' AND parentSpanId IS NULL
          GROUP BY traceId, spanId
        `),
        /Out of Memory/i,
      );
    } finally {
      await db.execute("SET memory_limit = '512MiB'");
    }
  });

  test("status filter applies before pagination", async () => {
    await seedRun({
      traceId: "ok1",
      entityName: "A",
      start: "2026-08-18 09:00:00",
      end: "2026-08-18 09:00:01",
    });
    await seedRun({
      traceId: "err1",
      entityName: "A",
      start: "2026-08-18 10:00:00",
      end: "2026-08-18 10:00:01",
      error: JSON.stringify({ message: "boom" }),
    });
    await seedRun({
      traceId: "err2",
      entityName: "A",
      start: "2026-08-18 11:00:00",
      end: "2026-08-18 11:00:01",
      error: JSON.stringify({ message: "boom2" }),
    });

    const errors = await listLiveTraces(db, { ...LIST_DEFAULTS, perPage: 1, status: "error" });
    assert.equal(errors.pagination.total, 2);
    assert.equal(errors.spans.length, 1);
    assert.equal(errors.spans[0]?.traceId, "err2");
    assert.equal(errors.pagination.hasMore, true);

    const running = await listLiveTraces(db, { ...LIST_DEFAULTS, status: "running" });
    assert.equal(running.pagination.total, 0);
  });

  test("window bounds and pagination", async () => {
    await seedRun({ traceId: "in1", entityName: "A", start: "2026-08-18 09:00:00" });
    await seedRun({ traceId: "out1", entityName: "A", start: "2026-08-17 09:00:00" });

    const { spans, pagination } = await listLiveTraces(db, LIST_DEFAULTS);
    assert.equal(pagination.total, 1);
    assert.equal(spans[0]?.traceId, "in1");

    const page2 = await listLiveTraces(db, { ...LIST_DEFAULTS, page: 1, perPage: 1 });
    assert.equal(page2.spans.length, 0);
    assert.equal(page2.pagination.hasMore, false);
  });
});

describe("traceVolume", () => {
  before(async () => {
    dir = await mkdtemp(join(tmpdir(), "trace-volume-"));
    db = new DuckDBConnection({ path: join(dir, "test.duckdb") });
    await db.execute(SPAN_EVENTS_DDL);
  });
  after(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await db.execute("DELETE FROM span_events");
  });

  test("counts runs per agent by status, roots in the window only", async () => {
    await seedRun({ traceId: "a1", entityName: "Leader", start: "2026-08-18 09:00:00", end: "2026-08-18 09:00:05" });
    await seedRun({ traceId: "a2", entityName: "Leader", start: "2026-08-18 10:00:00", end: "2026-08-18 10:00:05", error: JSON.stringify({ message: "boom" }) });
    await seedRun({ traceId: "a3", entityName: "Leader", start: "2026-08-18 11:00:00" });
    await seedRun({ traceId: "b1", entityName: "Worker", start: "2026-08-18 12:00:00", end: "2026-08-18 12:00:05" });
    await seedRun({ traceId: "old", entityName: "Worker", start: "2026-08-17 12:00:00", end: "2026-08-17 12:00:05" });

    const volume = await traceVolume(db, WINDOW);
    assert.equal(volume.total, 4);
    assert.deepEqual(volume.groups, [
      { slug: "leader", name: "Leader", completed: 1, errors: 1, running: 1, total: 3 },
      { slug: "worker", name: "Worker", completed: 1, errors: 0, running: 0, total: 1 },
    ]);
    // Child spans carry entityType 'llm'; asking for them counts no agent run.
    assert.equal((await traceVolume(db, { ...WINDOW, entityType: "llm" })).total, 0);
  });

  test("namesakes stay separate and a rename preserves the same agent's counts", async () => {
    await seedRun({ traceId: "a1", entityId: "agent-a", entityName: "Assistant", start: "2026-08-18 09:00:00", end: "2026-08-18 09:00:05" });
    await seedRun({ traceId: "b1", entityId: "agent-b", entityName: "Assistant", start: "2026-08-18 10:00:00", end: "2026-08-18 10:00:05", error: "{}" });
    await seedRun({ traceId: "a2", entityId: "agent-a", entityName: "Renamed", start: "2026-08-18 11:00:00" });
    const volume = await traceVolume(db, WINDOW);
    assert.equal(volume.total, 3);
    assert.deepEqual(volume.groups, [
      { slug: "agent-a", name: "Renamed", completed: 1, errors: 0, running: 1, total: 2 },
      { slug: "agent-b", name: "Assistant", completed: 0, errors: 1, running: 0, total: 1 },
    ]);
  });

  test("missing IDs are unattributed even when a name matches a known agent", async () => {
    await seedRun({ traceId: "a1", entityId: "agent-a", entityName: "Assistant", start: "2026-08-18 09:00:00", end: "2026-08-18 09:00:05" });
    await seedRun({ traceId: "u1", entityId: null, entityName: "Assistant", start: "2026-08-18 10:00:00" });
    const volume = await traceVolume(db, WINDOW);
    assert.equal(volume.groups.length, 2);
    assert.deepEqual(volume.groups.find((group) => group.slug === null), {
      slug: null, name: "Unknown", completed: 0, errors: 0, running: 1, total: 1,
    });
  });

  test("is exact past the 100 runs the Overview's page used to stop at", async () => {
    for (let i = 0; i < 130; i++) {
      const mm = String(i % 60).padStart(2, "0");
      const hh = String(Math.floor(i / 60) + 1).padStart(2, "0");
      await seedRun({ traceId: `r${i}`, entityName: "Leader", start: `2026-08-18 ${hh}:${mm}:00`, end: `2026-08-18 ${hh}:${mm}:30` });
    }
    const volume = await traceVolume(db, WINDOW);
    assert.equal(volume.total, 130);
    assert.equal(volume.groups[0]?.completed, 130);
  });

  test("reads no payload: counts under a budget the payload-carrying page can't fit", async () => {
    const huge = "x".repeat(5 * 1024 * 1024);
    for (let i = 0; i < 24; i++) {
      const hh = String(Math.floor(i / 2) + 1).padStart(2, "0");
      const mm = i % 2 === 0 ? "00" : "30";
      await seedRun({
        traceId: `big${i}`,
        entityName: "OCR",
        start: `2026-08-18 ${hh}:${mm}:00`,
        end: `2026-08-18 ${hh}:${mm}:30`,
        prompt: { image: `${huge}-${i}` },
      });
    }
    await db.execute("CHECKPOINT");
    try {
      // The budget the listLiveTraces test pins the stock shape failing at.
      await db.execute("SET memory_limit = '192MiB'");
      const volume = await traceVolume(db, WINDOW);
      assert.deepEqual(volume.groups, [{ slug: "ocr", name: "OCR", completed: 24, errors: 0, running: 0, total: 24 }]);
    } finally {
      await db.execute("SET memory_limit = '512MiB'");
    }
  });
});
