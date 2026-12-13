import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { DuckDBConnection } from "@mastra/duckdb";

import { compactObservabilityStore } from "./observability-compact.js";
import { LEGACY_PAYLOAD_CUTOFF, capLegacySpanPayloads } from "./observability-legacy-cap.js";
import { truncatePayload } from "./span-attribute-trim.js";

/**
 * Real DuckDB files. The decisive case is the last one: legacy rows too big
 * for any bulk read inside the budget, which is what kept one computer's
 * 2026-08-31 flood day in its store for six weeks (export and compaction both
 * failed on it). Capping them a row at a time has to fit where the bulk read
 * does not, and afterwards the bulk read has to fit too.
 */

const DDL = `CREATE TABLE span_events (
  eventType VARCHAR NOT NULL,
  timestamp TIMESTAMP NOT NULL,
  traceId VARCHAR NOT NULL,
  spanId VARCHAR NOT NULL,
  parentSpanId VARCHAR,
  name VARCHAR,
  attributes JSON,
  input JSON,
  output JSON
)`;

const LEGACY = "2026-08-31 12:00:00";
const CURRENT = "2026-10-12 12:00:00";

let dir: string;
let dbPath: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "obs-legacy-cap-"));
  dbPath = join(dir, "observability.duckdb");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function withDb<T>(fn: (db: DuckDBConnection) => Promise<T>): Promise<T> {
  const db = new DuckDBConnection({ path: dbPath });
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

const v = (value: unknown) => DuckDBConnection.sqlValue(value);

async function insert(
  db: DuckDBConnection,
  row: { ts: string; spanId: string; input?: string | null; output?: string | null; attributes?: string | null },
): Promise<void> {
  await db.execute(
    `INSERT INTO span_events (eventType, timestamp, traceId, spanId, name, attributes, input, output)
     VALUES ('end', TIMESTAMP '${row.ts}', 'trace-1', ${v(row.spanId)}, ${v(`span ${row.spanId}`)},
             ${v(row.attributes ?? null)}, ${v(row.input ?? null)}, ${v(row.output ?? null)})`,
  );
}

type Row = { spanId: string; name: string; ts: unknown; input: string | null; output: string | null; attributes: string | null };

async function rowsBySpan(): Promise<Map<string, Row>> {
  return withDb(async (db) => {
    const rows = await db.query<Row>(
      `SELECT spanId, name, timestamp AS ts, CAST(input AS VARCHAR) AS input,
              CAST(output AS VARCHAR) AS output, CAST(attributes AS VARCHAR) AS attributes
       FROM span_events`,
    );
    return new Map(rows.map((r) => [r.spanId, r]));
  });
}

describe("capLegacySpanPayloads", () => {
  it("skips without touching anything when there is nothing to do", async () => {
    assert.deepEqual(await capLegacySpanPayloads(dbPath), { status: "skipped", reason: "no store file" });

    await withDb((db) => db.execute("CREATE TABLE other (x INTEGER)"));
    assert.deepEqual(await capLegacySpanPayloads(dbPath), { status: "skipped", reason: "no span table" });

    await withDb(async (db) => {
      await db.execute(DDL);
      await insert(db, { ts: CURRENT, spanId: "new", input: JSON.stringify("y".repeat(5000)) });
    });
    assert.deepEqual(await capLegacySpanPayloads(dbPath, { maxChars: 1024 }), {
      status: "skipped",
      reason: "no legacy rows",
    });
  });

  it("caps oversized legacy payloads exactly as the write-time trimmer would, and nothing else", async () => {
    const bigInput = JSON.stringify({ messages: [{ role: "user", content: `lark reference ${"a".repeat(6000)}` }] });
    const bigOutput = JSON.stringify({ text: `reply ${"b".repeat(3000)}` });
    const bigAttributes = JSON.stringify({ blob: "c".repeat(4000) });
    await withDb(async (db) => {
      await db.execute(DDL);
      await insert(db, { ts: LEGACY, spanId: "legacy-big-in", input: bigInput, output: JSON.stringify({ ok: true }) });
      await insert(db, { ts: LEGACY, spanId: "legacy-big-out", input: JSON.stringify("hi"), output: bigOutput });
      await insert(db, { ts: LEGACY, spanId: "legacy-small", input: JSON.stringify({ q: "small" }), attributes: bigAttributes });
      await insert(db, { ts: CURRENT, spanId: "current-big", input: bigInput });
    });
    await writeFile(`${dbPath}.compact-state.json`, JSON.stringify({ lastFutileBytes: 1 }), "utf8");

    const outcome = await capLegacySpanPayloads(dbPath, { maxChars: 1024 });
    assert.equal(outcome.status, "capped");
    assert.equal(outcome.status === "capped" && outcome.rows, 2);
    assert.equal(outcome.status === "capped" && outcome.complete, true);

    const rows = await rowsBySpan();
    assert.equal(rows.size, 4, "a rewrite must never add or lose a row");
    // Stored as the trimmer's output: a JSON string holding the cut text.
    assert.equal(JSON.parse(rows.get("legacy-big-in")!.input!), truncatePayload(bigInput, 1024));
    assert.equal(rows.get("legacy-big-in")!.output, JSON.stringify({ ok: true }));
    assert.equal(rows.get("legacy-big-in")!.name, "span legacy-big-in");
    assert.equal(String(rows.get("legacy-big-in")!.ts), String(rows.get("legacy-big-out")!.ts));
    assert.equal(JSON.parse(rows.get("legacy-big-out")!.output!), truncatePayload(bigOutput, 1024));
    // Columns the write-time trimmer doesn't cap as a whole are left alone.
    assert.equal(rows.get("legacy-small")!.attributes, bigAttributes);
    assert.equal(rows.get("legacy-small")!.input, JSON.stringify({ q: "small" }));
    // Rows written after the cutoff were capped on the way in; never rewritten here.
    assert.equal(rows.get("current-big")!.input, bigInput);
    // The originals are dead rows now, which is compaction's job: drop the memo.
    await assert.rejects(readFile(`${dbPath}.compact-state.json`, "utf8"));
  });

  it("is a no-op on the next boot", async () => {
    await withDb(async (db) => {
      await db.execute(DDL);
      await insert(db, { ts: LEGACY, spanId: "legacy-big", input: JSON.stringify("z".repeat(5000)) });
    });
    assert.equal((await capLegacySpanPayloads(dbPath, { maxChars: 1024 })).status, "capped");
    assert.deepEqual(await capLegacySpanPayloads(dbPath, { maxChars: 1024 }), {
      status: "skipped",
      reason: "no oversized legacy rows",
    });
  });

  it("leaves the rest for the next boot when the time budget is spent", async () => {
    await withDb(async (db) => {
      await db.execute(DDL);
      await insert(db, { ts: LEGACY, spanId: "legacy-big", input: JSON.stringify("z".repeat(5000)) });
    });
    assert.deepEqual(await capLegacySpanPayloads(dbPath, { maxChars: 1024, budgetMs: -1 }), {
      status: "skipped",
      reason: "budget spent",
    });
    assert.equal((await rowsBySpan()).get("legacy-big")!.input, JSON.stringify("z".repeat(5000)));
  });

  it("caps rows no bulk read fits in the budget, after which export and compaction fit", async () => {
    // 160 legacy rows of ~600 KB inputs: ~95 MB in one column, against a 64 MiB
    // budget. A bulk read of that column holds a whole vector of them at once.
    await withDb(async (db) => {
      await db.execute(DDL);
      await db.execute(
        `INSERT INTO span_events (eventType, timestamp, traceId, spanId, name, input, output)
         SELECT 'end', TIMESTAMP '${LEGACY}', 'flood', 'span-' || i, 'llm step',
                to_json(repeat(md5(i::VARCHAR), 19000)), to_json('done')
         FROM range(160) t(i)`,
      );
      await db.execute("CHECKPOINT");
    });
    const parquet = join(dir, "day.parquet");
    const exportDay = () =>
      withDb(async (db) => {
        await db.executeBatch(["SET memory_limit = '64MiB'", "SET threads = 2", "SET preserve_insertion_order = false"]);
        await db.execute(
          `COPY (SELECT * FROM span_events WHERE timestamp < TIMESTAMP '${LEGACY_PAYLOAD_CUTOFF} 00:00:00')
           TO '${parquet}' (FORMAT parquet, COMPRESSION zstd)`,
        );
      });

    // The disease: the day can't be exported, so retention never removes it.
    await assert.rejects(exportDay(), /Out of Memory/i);

    const outcome = await capLegacySpanPayloads(dbPath, { memoryLimitMiB: 64 });
    assert.equal(outcome.status, "capped");
    assert.equal(outcome.status === "capped" && outcome.rows, 160);
    // Compaction drops the originals, which scans would otherwise keep reading.
    const compacted = await compactObservabilityStore(dbPath, { minBytes: 0, memoryLimitMiB: 64 });
    assert.equal(compacted.status, "compacted");

    await exportDay();
    assert.ok((await stat(parquet)).size > 0);
    const left = await withDb((db) =>
      db.query<{ n: bigint; longest: bigint }>(
        "SELECT count(*) AS n, max(length(CAST(input AS VARCHAR))) AS longest FROM span_events",
      ),
    );
    assert.equal(Number(left[0]?.n), 160);
    assert.ok(Number(left[0]?.longest) <= 65_536 + 40, `longest input ${left[0]?.longest}`);
  });
});
