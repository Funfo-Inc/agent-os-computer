import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { DuckDBConnection } from "@mastra/duckdb";

import { exportArchiveDay, planArchive, queryArchive } from "./observability-archive.js";

/**
 * End-to-end over a real DuckDB: seed span_events → plan → export (Parquet
 * lands where the "presigned URL" points via a local fetch stub) → the rows
 * are gone from the hot table → queryArchive reconstructs the same spans from
 * the Parquet file, including the midnight-straddler and the status tri-state.
 */

const SPAN_EVENTS_DDL = `
CREATE TABLE IF NOT EXISTS span_events (
  eventType VARCHAR NOT NULL,
  timestamp TIMESTAMP NOT NULL,
  cursorId BIGINT,
  traceId VARCHAR NOT NULL,
  spanId VARCHAR NOT NULL,
  parentSpanId VARCHAR,
  experimentId VARCHAR,
  entityType VARCHAR,
  entityId VARCHAR,
  entityName VARCHAR,
  entityVersionId VARCHAR,
  userId VARCHAR,
  organizationId VARCHAR,
  resourceId VARCHAR,
  runId VARCHAR,
  sessionId VARCHAR,
  threadId VARCHAR,
  requestId VARCHAR,
  environment VARCHAR,
  source VARCHAR,
  serviceName VARCHAR,
  requestContext JSON,
  name VARCHAR,
  spanType VARCHAR,
  isEvent BOOLEAN,
  endedAt TIMESTAMP,
  attributes JSON,
  metadata JSON,
  tags JSON,
  scope JSON,
  links JSON,
  input JSON,
  output JSON,
  error JSON
)`;

const OTHER_TABLES = ["metric_events", "log_events", "score_events", "feedback_events"];

let db: DuckDBConnection;
let dir: string;
let originalFetch: typeof globalThis.fetch;

/** Serve file:// PUT/GET so presigned-URL plumbing works without a network. */
function stubFetch() {
  originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    const u = String(url);
    if (!u.startsWith("file://")) return originalFetch(url as string, init);
    const path = u.slice("file://".length);
    if (init?.method === "PUT") {
      await writeFile(path, Buffer.from(init.body as Buffer));
      return new Response(null, { status: 200 });
    }
    const bytes = await readFile(path);
    return new Response(new Uint8Array(bytes), { status: 200 });
  }) as typeof globalThis.fetch;
}

beforeEach(async () => {
  db = new DuckDBConnection({ path: ":memory:" });
  await db.execute(SPAN_EVENTS_DDL);
  for (const t of OTHER_TABLES) {
    await db.execute(
      `CREATE TABLE IF NOT EXISTS ${t} (timestamp TIMESTAMP NOT NULL, cursorId BIGINT)`,
    );
  }
  dir = await mkdtemp(join(tmpdir(), "obs-archive-test-"));
  stubFetch();
});

afterEach(async () => {
  globalThis.fetch = originalFetch;
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

async function seedSpan(input: {
  traceId: string;
  spanId: string;
  start: string;
  end?: string;
  entityType?: string;
  entityName?: string;
  parentSpanId?: string;
  error?: string;
}) {
  await db.execute(
    `INSERT INTO span_events (eventType, timestamp, traceId, spanId, parentSpanId, entityType, entityName, name)
     VALUES ('start', TIMESTAMP '${input.start}', '${input.traceId}', '${input.spanId}',
             ${input.parentSpanId ? `'${input.parentSpanId}'` : "NULL"},
             '${input.entityType ?? "agent"}', '${input.entityName ?? "Agent A"}', 'run')`,
  );
  if (input.end) {
    await db.execute(
      `INSERT INTO span_events (eventType, timestamp, traceId, spanId, endedAt, error)
       VALUES ('end', TIMESTAMP '${input.end}', '${input.traceId}', '${input.spanId}',
               TIMESTAMP '${input.end}', ${input.error ? `'${input.error}'` : "NULL"})`,
    );
  }
}

describe("observability archive", () => {
  it("plans, exports, deletes, and reconstructs — including a midnight straddler", async () => {
    // Day 1: one clean success + one error trace.
    await seedSpan({ traceId: "t1", spanId: "s1", start: "2026-07-01 10:00:00", end: "2026-07-01 10:01:00" });
    await seedSpan({
      traceId: "t2", spanId: "s2", start: "2026-07-01 11:00:00", end: "2026-07-01 11:00:30",
      error: '{"message":"boom"}',
    });
    // Straddler: starts day 1, ends day 2 — its events split across partitions.
    await seedSpan({ traceId: "t3", spanId: "s3", start: "2026-07-01 23:59:00", end: "2026-07-02 00:01:00" });
    // Day 2 also has a normal run, plus a child span that must NOT appear in list mode.
    await seedSpan({ traceId: "t4", spanId: "s4", start: "2026-07-02 09:00:00", end: "2026-07-02 09:02:00" });
    await seedSpan({
      traceId: "t4", spanId: "s4-child", start: "2026-07-02 09:00:10", end: "2026-07-02 09:01:00",
      parentSpanId: "s4", entityType: "tool", entityName: "some_tool",
    });

    const plan = await planArchive(db, "2026-07-10");
    assert.deepEqual(plan.spans.map((d) => d.day), ["2026-07-01", "2026-07-02"]);

    const day1 = join(dir, "day1.parquet");
    const day2 = join(dir, "day2.parquet");
    const r1 = await exportArchiveDay(db, { domain: "spans", day: "2026-07-01", putUrl: `file://${day1}` });
    const r2 = await exportArchiveDay(db, { domain: "spans", day: "2026-07-02", putUrl: `file://${day2}` });
    assert.equal(r1.rows, 5); // t1 start/end + t2 start/end + straddler start
    assert.equal(r2.rows, 5); // straddler end + t4 start/end + child start/end
    assert.ok(r1.bytes > 0 && r2.bytes > 0);

    // Hot table is empty now — the sweep genuinely bounds the store.
    const left = await db.query<{ n: number | bigint }>("SELECT count(*) AS n FROM span_events");
    assert.equal(Number(left[0]?.n), 0);

    // Re-export of an already-swept day is a clean no-op (idempotent retry).
    const again = await exportArchiveDay(db, { domain: "spans", day: "2026-07-01", putUrl: `file://${day1}` });
    assert.equal(again.rows, 0);

    // List mode over both partitions: 4 root agent traces, newest first;
    // the tool child span is excluded.
    const list = await queryArchive(db, {
      getUrls: [`file://${day1}`, `file://${day2}`],
      mode: "list",
    });
    assert.equal(list.pagination.total, 4);
    assert.deepEqual(list.spans.map((s) => s.traceId), ["t4", "t3", "t2", "t1"]);
    assert.equal(list.spans.find((s) => s.traceId === "t2")?.status, "error");
    assert.equal(list.spans.find((s) => s.traceId === "t1")?.status, "success");
    // The straddler reconstructed whole: startedAt from day 1, endedAt from day 2.
    const straddler = list.spans.find((s) => s.traceId === "t3");
    assert.equal(straddler?.status, "success");
    assert.ok(straddler?.startedAt?.startsWith("2026-07-01T23:59"));
    assert.ok(straddler?.endedAt?.startsWith("2026-07-02T00:01"));

    // Time-bounded list narrows correctly.
    const day2Only = await queryArchive(db, {
      getUrls: [`file://${day1}`, `file://${day2}`],
      mode: "list",
      start: "2026-07-02T00:00:00Z",
    });
    assert.deepEqual(day2Only.spans.map((s) => s.traceId), ["t4"]);

    // Trace mode returns the full tree including the child span.
    const detail = await queryArchive(db, {
      getUrls: [`file://${day2}`],
      mode: "trace",
      traceId: "t4",
    });
    assert.deepEqual(detail.spans.map((s) => s.spanId), ["s4", "s4-child"]);
    assert.equal(detail.spans[1]?.entityName, "some_tool");
  });

  it("truncates giant payloads in list mode but keeps them whole in trace mode", async () => {
    const giant = "x".repeat(100_000);
    await db.execute(
      `INSERT INTO span_events (eventType, timestamp, traceId, spanId, entityType, entityName, name, input)
       VALUES ('start', TIMESTAMP '2026-07-05 10:00:00', 'tg', 'sg', 'agent', 'Agent G', 'run', '"${giant}"')`,
    );
    await db.execute(
      `INSERT INTO span_events (eventType, timestamp, traceId, spanId, endedAt)
       VALUES ('end', TIMESTAMP '2026-07-05 10:05:00', 'tg', 'sg', TIMESTAMP '2026-07-05 10:05:00')`,
    );
    const file = join(dir, "giant.parquet");
    await exportArchiveDay(db, { domain: "spans", day: "2026-07-05", putUrl: `file://${file}` });

    // List mode: the aggregate state never holds the full payload — the
    // returned preview is capped (this is what keeps the 512 MiB budget safe
    // against the 2026-07 pathological-era partitions).
    const list = await queryArchive(db, { getUrls: [`file://${file}`], mode: "list" });
    const row = list.spans.find((s) => s.traceId === "tg");
    assert.ok(row);
    const preview = typeof row.input === "string" ? row.input : JSON.stringify(row.input);
    assert.ok(preview.length <= 4100, `list preview should be capped, got ${preview.length}`);

    // Trace mode: full fidelity for the one requested trace.
    const detail = await queryArchive(db, {
      getUrls: [`file://${file}`],
      mode: "trace",
      traceId: "tg",
    });
    const full = detail.spans[0]?.input;
    assert.equal(typeof full === "string" ? full.length : -1, 100_000);
  });

  it("lists from the root spans alone, whatever the children carry", async () => {
    // One agent run whose ~2,000 prompt-echo children each carry 20 KB in every
    // payload column (~200 MB): the shape of a busy pre-0.153.0 day. The list
    // only shows roots, so the children must never reach the aggregate.
    await seedSpan({ traceId: "tr", spanId: "root", start: "2026-07-06 10:00:00", end: "2026-07-06 10:30:00" });
    const blob = `'"${"y".repeat(20_000)}"'`;
    await db.execute(
      `INSERT INTO span_events (eventType, timestamp, traceId, spanId, parentSpanId, spanType, name,
                                input, output, attributes, metadata, error)
       SELECT 'start', TIMESTAMP '2026-07-06 10:00:00' + to_seconds(i), 'tr', 'c' || i, 'root',
              'processor_run', 'processor', ${blob}, ${blob}, ${blob}, ${blob}, NULL
       FROM range(2000) t(i)`,
    );
    const file = join(dir, "children.parquet");
    await exportArchiveDay(db, { domain: "spans", day: "2026-07-06", putUrl: `file://${file}` });

    await db.execute("SET memory_limit = '64MB'");
    await db.execute("SET threads = 1");
    const list = await queryArchive(db, { getUrls: [`file://${file}`], mode: "list" });
    assert.deepEqual(list.spans.map((s) => s.spanId), ["root"]);
    assert.equal(list.pagination.total, 1);
  });

  it("caps partition fan-out", async () => {
    const urls = Array.from({ length: 63 }, (_, i) => `file:///nope-${i}.parquet`);
    await assert.rejects(
      queryArchive(db, { getUrls: urls, mode: "list" }),
      /too many partitions/,
    );
  });

  it("drops the futile-compaction memo when an export deletes rows", async () => {
    // The export is the only thing that DELETEs from this store, so it is the
    // one event that invalidates "a rewrite would save nothing". A memo left
    // in place here suppressed compaction on one computer until the file had grown
    // another ~550 MB past its recorded 3.0 GB (measured 2026-08-24).
    //
    // Own FILE-backed connection: the shared fixture is :memory:, where the
    // memo cannot exist — invalidation resolves the path from the connection
    // itself, which is also what this exercises.
    const dir = await mkdtemp(join(tmpdir(), "obs-archive-memo-"));
    const filePath = join(dir, "observability.duckdb");
    const fileDb = new DuckDBConnection({ path: filePath });
    try {
      await fileDb.execute(SPAN_EVENTS_DDL);
      await fileDb.execute(
        `INSERT INTO span_events (eventType, timestamp, traceId, spanId, name)
         VALUES ('start', TIMESTAMP '2026-07-07 09:00:00', 'm1', 's1', 'run')`,
      );
      const memoPath = `${filePath}.compact-state.json`;
      await writeFile(memoPath, JSON.stringify({ lastFutileBytes: 123 }), "utf8");

      const out = await exportArchiveDay(fileDb, {
        domain: "spans",
        day: "2026-07-07",
        putUrl: `file://${join(dir, "day.parquet")}`,
      });
      assert.equal(out.rows, 1);
      assert.equal(
        await stat(memoPath).then(() => true, () => false),
        false,
        "memo must be removed once rows have been deleted",
      );
    } finally {
      await fileDb.close().catch(() => undefined);
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("rejects bad domains and days", async () => {
    await assert.rejects(
      exportArchiveDay(db, { domain: "nope", day: "2026-07-01", putUrl: "file:///x" }),
      /invalid domain/,
    );
    await assert.rejects(
      exportArchiveDay(db, { domain: "spans", day: "07-01", putUrl: "file:///x" }),
      /invalid day/,
    );
    await assert.rejects(planArchive(db, "yesterday"), /invalid day/);
  });
});
