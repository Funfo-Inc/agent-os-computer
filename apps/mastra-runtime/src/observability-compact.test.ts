import assert from "node:assert/strict";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { DuckDBConnection } from "@mastra/duckdb";

import {
  COMPACT_MIN_BYTES,
  COMPACT_RETRY_GROWTH,
  compactObservabilityStore,
  invalidateCompactionMemo,
  shouldAttemptCompaction,
} from "./observability-compact.js";

/**
 * End-to-end over a real DuckDB file: churn it the way the retention sweep
 * does (bulk insert, archive-and-delete most of it), then compact and assert
 * the file actually shrank, every surviving row is still there, and the store
 * reopens clean afterwards.
 *
 * The last part matters more than it looks: the swap has to take the old WAL
 * with it, or DuckDB replays a stale WAL against the new file on open.
 */

let dir: string;
let dbPath: string;

/** Seed a store with poorly-compressible payloads, then delete `keepEvery`-th. */
async function seedAndChurn(rows: number, keepEvery: number): Promise<number> {
  const db = new DuckDBConnection({ path: dbPath });
  await db.execute("CREATE TABLE span_events (ts TIMESTAMP, traceId VARCHAR, payload VARCHAR)");
  await db.execute("CREATE TABLE metric_events (ts TIMESTAMP, v DOUBLE)");
  await db.execute(
    `INSERT INTO span_events
     SELECT now(), md5(i::VARCHAR), repeat(md5((i*7)::VARCHAR), 40) FROM range(${rows}) t(i)`,
  );
  await db.execute(`INSERT INTO metric_events SELECT now(), i FROM range(500) t(i)`);
  await db.execute("CHECKPOINT");
  await db.execute(`DELETE FROM span_events WHERE rowid % ${keepEvery} <> 0`);
  await db.execute("CHECKPOINT");
  const left = await db.query<{ n: bigint | number }>("SELECT count(*) AS n FROM span_events");
  const surviving = Number(left[0]?.n ?? 0);
  await db.close();
  return surviving;
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "obs-compact-test-"));
  dbPath = join(dir, "observability.duckdb");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("shouldAttemptCompaction", () => {
  it("ignores files too small to be worth rewriting", () => {
    assert.equal(shouldAttemptCompaction(COMPACT_MIN_BYTES - 1, undefined), false);
    assert.equal(shouldAttemptCompaction(COMPACT_MIN_BYTES, undefined), true);
  });

  it("does not repeat a futile attempt until the file has grown", () => {
    const futile = 1_000 * 1024 ** 2;
    assert.equal(shouldAttemptCompaction(futile, futile), false);
    assert.equal(shouldAttemptCompaction(futile * 1.1, futile), false);
    assert.equal(shouldAttemptCompaction(futile * COMPACT_RETRY_GROWTH, futile), true);
  });
});

describe("invalidateCompactionMemo", () => {
  it("lets a memo-suppressed store compact again once rows have been deleted", async () => {
    // The live sequence (2026-08-24), end to end. A futile memo written
    // while the store was mostly live data must stop suppressing compaction
    // the moment retention deletes rows — otherwise the file cannot shrink
    // until it has grown ANOTHER 25% of dead weight first.
    const surviving = await seedAndChurn(120_000, 10);
    const grown = (await stat(dbPath)).size;

    // A memo stamped at the current size: compaction is suppressed.
    await writeFile(
      `${dbPath}.compact-state.json`,
      JSON.stringify({ lastFutileBytes: grown }),
      "utf8",
    );
    const suppressed = await compactObservabilityStore(dbPath, { minBytes: 0 });
    assert.equal(suppressed.status, "skipped", JSON.stringify(suppressed));

    // The archive sweep deletes rows -> the memo's premise is gone.
    await invalidateCompactionMemo(dbPath);

    const outcome = await compactObservabilityStore(dbPath, { minBytes: 0 });
    assert.equal(outcome.status, "compacted", JSON.stringify(outcome));
    if (outcome.status !== "compacted") return;
    assert.ok(outcome.newBytes < grown, `expected shrink, got ${outcome.newBytes} >= ${grown}`);
    assert.equal(
      outcome.tables.find((t) => t.name.endsWith("span_events"))?.rows,
      surviving,
    );
  });

  it("is a no-op when there is no memo", async () => {
    await invalidateCompactionMemo(dbPath); // must not throw
  });
});

describe("compactObservabilityStore", () => {
  it("shrinks a churned store and preserves every surviving row", async () => {
    const surviving = await seedAndChurn(120_000, 10);
    const before = (await stat(dbPath)).size;

    // minBytes: 0 so the test doesn't need a 256 MB fixture.
    const outcome = await compactObservabilityStore(dbPath, { minBytes: 0 });
    assert.equal(outcome.status, "compacted", JSON.stringify(outcome));
    if (outcome.status !== "compacted") return;

    const after = (await stat(dbPath)).size;
    assert.ok(after < before, `expected shrink, got ${before} -> ${after}`);
    assert.equal(outcome.fileBytes, before);
    assert.equal(outcome.newBytes, after);

    // Reopen: the swapped-in file must be a working store with the same rows.
    const db = new DuckDBConnection({ path: dbPath });
    const spans = await db.query<{ n: bigint | number }>("SELECT count(*) AS n FROM span_events");
    const metrics = await db.query<{ n: bigint | number }>(
      "SELECT count(*) AS n FROM metric_events",
    );
    assert.equal(Number(spans[0]?.n ?? 0), surviving);
    assert.equal(Number(metrics[0]?.n ?? 0), 500);
    await db.close();
  });

  it("leaves no candidate, retired file, or stale WAL behind", async () => {
    await seedAndChurn(60_000, 10);
    await compactObservabilityStore(dbPath, { minBytes: 0 });
    for (const leftover of [`${dbPath}.compact`, `${dbPath}.old`, `${dbPath}.wal`]) {
      await assert.rejects(() => stat(leftover), `${leftover} should be gone`);
    }
  });

  it("discards a stale candidate from a crashed earlier attempt", async () => {
    await seedAndChurn(60_000, 10);
    // Garbage at the candidate path must not be mistaken for a valid rewrite.
    await writeFile(`${dbPath}.compact`, "not a database", "utf8");
    const outcome = await compactObservabilityStore(dbPath, { minBytes: 0 });
    assert.equal(outcome.status, "compacted", JSON.stringify(outcome));

    const db = new DuckDBConnection({ path: dbPath });
    const rows = await db.query<{ n: bigint | number }>("SELECT count(*) AS n FROM span_events");
    assert.ok(Number(rows[0]?.n ?? 0) > 0);
    await db.close();
  });

  it("refuses to swap when the rewrite saves nothing", async () => {
    // No deletes: the file is all live data, so a copy is the same size.
    const db = new DuckDBConnection({ path: dbPath });
    await db.execute("CREATE TABLE span_events (ts TIMESTAMP, payload VARCHAR)");
    await db.execute(
      "INSERT INTO span_events SELECT now(), repeat(md5(i::VARCHAR), 40) FROM range(40000) t(i)",
    );
    await db.execute("CHECKPOINT");
    await db.close();
    const before = (await stat(dbPath)).size;

    const outcome = await compactObservabilityStore(dbPath, { minBytes: 0 });
    assert.equal(outcome.status, "abandoned");
    if (outcome.status === "abandoned") assert.match(outcome.reason, /insufficient saving/);
    assert.equal((await stat(dbPath)).size, before, "original must be untouched");

    // And it remembers, so the next boot doesn't repeat the same futile copy.
    const second = await compactObservabilityStore(dbPath, { minBytes: 0 });
    assert.equal(second.status, "skipped");
  });

  it("skips a store below the size threshold", async () => {
    await seedAndChurn(1_000, 10);
    const outcome = await compactObservabilityStore(dbPath);
    assert.equal(outcome.status, "skipped");
    if (outcome.status === "skipped") assert.match(outcome.reason, /below threshold/);
  });

  it("skips cleanly when there is no store yet", async () => {
    const outcome = await compactObservabilityStore(join(dir, "absent.duckdb"), { minBytes: 0 });
    assert.equal(outcome.status, "skipped");
  });

  it("never throws on a corrupt store — a boot must not be blocked", async () => {
    await writeFile(dbPath, "this is not a duckdb file", "utf8");
    const outcome = await compactObservabilityStore(dbPath, { minBytes: 0 });
    assert.equal(outcome.status, "abandoned");
    // The unreadable original is left exactly as found for a human to look at.
    assert.equal((await stat(dbPath)).size, "this is not a duckdb file".length);
  });

  it("does not repeat a failed copy on every boot, until rows are deleted", async () => {
    // One agent computer spent ~70 s of each boot on a copy that could only fail.
    await writeFile(dbPath, "this is not a duckdb file", "utf8");
    assert.equal((await compactObservabilityStore(dbPath, { minBytes: 0 })).status, "abandoned");
    assert.deepEqual(await compactObservabilityStore(dbPath, { minBytes: 0 }), {
      status: "skipped",
      reason: "below threshold",
      fileBytes: "this is not a duckdb file".length,
    });
    await invalidateCompactionMemo(dbPath);
    assert.equal((await compactObservabilityStore(dbPath, { minBytes: 0 })).status, "abandoned");
  });
});
