import assert from "node:assert/strict";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { DuckDBConnection } from "@mastra/duckdb";

import {
  classifyStoreFatal,
  FatalReopenGuard,
  ObservabilityStoreParkedError,
  SelfHealingDuckDBConnection,
  type SelfHealingOptions,
} from "./observability-reopen.js";
import { QUARANTINE_SUFFIX } from "./observability-store-guard.js";

/** Verbatim from a live agent computer, 2026-08-31: what every query returns once the instance is dead. */
const INVALIDATED_MESSAGE =
  'FATAL Error: Failed: database has been invalidated because of a previous fatal error. ' +
  'The database must be restarted prior to being used again.\nOriginal error: "Transaction COMMIT ' +
  'succeeded and is durable, but the autocheckpoint failed. Reopen the database instance to recover. ' +
  'Failed to create checkpoint because of error: failed to pin block of size 256.0 KiB (511.7 MiB/512.0 MiB used)"';

/** What the op that KILLED the instance sees — its COMMIT is already durable. */
const CHECKPOINT_MESSAGE =
  "Transaction COMMIT succeeded and is durable, but the autocheckpoint failed. " +
  "Reopen the database instance to recover. Failed to create checkpoint because of error: " +
  "failed to pin block of size 256.0 KiB (511.7 MiB/512.0 MiB used)";

/** An ordinary budget rejection — the instance survives these. */
const PLAIN_OOM_MESSAGE =
  "Out of Memory Error: failed to pin block of size 256.0 KiB (511.8 MiB/512.0 MiB used)";

describe("classifyStoreFatal", () => {
  it("classifies the invalidated-instance signature as retryable", () => {
    // The invalidated message CONTAINS the checkpoint text ("Original error:
    // ..."), so precedence matters: it must classify by its outer marker.
    assert.equal(classifyStoreFatal(new Error(INVALIDATED_MESSAGE)), "invalidated");
  });

  it("classifies the autocheckpoint failure as fatal but NOT retryable", () => {
    assert.equal(classifyStoreFatal(new Error(CHECKPOINT_MESSAGE)), "fatal");
  });

  it("treats an unrecognized FATAL as fatal — this store invents new signatures", () => {
    assert.equal(classifyStoreFatal(new Error("FATAL Error: something new")), "fatal");
  });

  it("classifies a parked store as retryable — the statement never ran", () => {
    assert.equal(classifyStoreFatal(new ObservabilityStoreParkedError("disk full")), "invalidated");
  });

  it("leaves ordinary errors alone — a query OOM must never bounce the store", () => {
    assert.equal(classifyStoreFatal(new Error(PLAIN_OOM_MESSAGE)), null);
    assert.equal(classifyStoreFatal(new Error("Parser Error: syntax error at or near")), null);
    assert.equal(classifyStoreFatal("not even an Error"), null);
  });
});

function makeGuard(opts?: {
  reopenError?: Error;
  cooldownMs?: number;
  now?: () => number;
}): { guard: FatalReopenGuard; reopens: () => number } {
  let reopens = 0;
  const guard = new FatalReopenGuard({
    reopen: async () => {
      reopens += 1;
      if (opts?.reopenError) throw opts.reopenError;
    },
    cooldownMs: opts?.cooldownMs,
    now: opts?.now,
  });
  return { guard, reopens: () => reopens };
}

/** An op that fails `failures` times with `error`, then succeeds. */
function flakyOp(failures: number, error: Error): { op: () => Promise<string>; calls: () => number } {
  let calls = 0;
  return {
    op: async () => {
      calls += 1;
      if (calls <= failures) throw error;
      return "ok";
    },
    calls: () => calls,
  };
}

describe("FatalReopenGuard", () => {
  it("reopens on an invalidated-instance error and retries the op once", async () => {
    const { guard, reopens } = makeGuard();
    const { op, calls } = flakyOp(1, new Error(INVALIDATED_MESSAGE));
    assert.equal(await guard.run(op), "ok");
    assert.equal(reopens(), 1);
    assert.equal(calls(), 2);
  });

  it("reopens on the checkpoint fatal but rethrows — the COMMIT was durable", async () => {
    const { guard, reopens } = makeGuard();
    const { op, calls } = flakyOp(1, new Error(CHECKPOINT_MESSAGE));
    await assert.rejects(guard.run(op), /autocheckpoint failed/);
    assert.equal(reopens(), 1, "the store is healed for the NEXT op");
    assert.equal(calls(), 1, "the ambiguous op is not re-run");
  });

  it("does not reopen on ordinary errors", async () => {
    const { guard, reopens } = makeGuard();
    await assert.rejects(
      guard.run(async () => {
        throw new Error(PLAIN_OOM_MESSAGE);
      }),
      /Out of Memory/,
    );
    assert.equal(reopens(), 0);
  });

  it("rethrows the caller's error when the reopen itself fails", async () => {
    const { guard, reopens } = makeGuard({ reopenError: new Error("file is locked") });
    const { op, calls } = flakyOp(2, new Error(INVALIDATED_MESSAGE));
    await assert.rejects(guard.run(op), /database has been invalidated/);
    assert.equal(reopens(), 1);
    assert.equal(calls(), 1, "no retry against a store that did not come back");
  });

  it("enforces the cooldown between attempts, then allows the next one", async () => {
    let clock = 0;
    const { guard, reopens } = makeGuard({ cooldownMs: 60_000, now: () => clock });
    const fail = async () => {
      throw new Error(INVALIDATED_MESSAGE);
    };

    await assert.rejects(guard.run(fail));
    assert.equal(reopens(), 1);

    // Within the cooldown a fresh fatal does NOT trigger another attempt —
    // this is what stops an ingest flood from bouncing the store in a loop.
    clock = 30_000;
    await assert.rejects(guard.run(fail));
    assert.equal(reopens(), 1);

    clock = 61_000;
    await assert.rejects(guard.run(fail));
    assert.equal(reopens(), 2);
  });

  it("joins concurrent fatals into a single reopen, and both ops retry", async () => {
    let reopens = 0;
    let releaseReopen!: () => void;
    const reopenStarted = new Promise<void>((resolve) => {
      releaseReopen = resolve;
    });
    const guard = new FatalReopenGuard({
      reopen: async () => {
        reopens += 1;
        await reopenStarted;
      },
    });
    const a = flakyOp(1, new Error(INVALIDATED_MESSAGE));
    const b = flakyOp(1, new Error(INVALIDATED_MESSAGE));
    const running = Promise.all([guard.run(a.op), guard.run(b.op)]);
    // Give both ops time to fail and reach the guard before releasing.
    await new Promise((resolve) => setImmediate(resolve));
    releaseReopen();
    assert.deepEqual(await running, ["ok", "ok"]);
    assert.equal(reopens, 1);
    assert.equal(a.calls(), 2);
    assert.equal(b.calls(), 2);
  });

  it("logs a cooldown refusal once, not once per write", async () => {
    let clock = 0;
    const lines: string[] = [];
    const guard = new FatalReopenGuard({
      reopen: async () => undefined,
      log: (line) => lines.push(line),
      cooldownMs: 60_000,
      now: () => clock,
    });
    const fail = async () => {
      throw new Error(INVALIDATED_MESSAGE);
    };
    await assert.rejects(guard.run(fail));
    clock = 1_000;
    for (let i = 0; i < 5; i++) await assert.rejects(guard.run(fail));
    assert.equal(lines.filter((l) => l.includes("within cooldown")).length, 1);
    // A new window is news again.
    clock = 61_000;
    await assert.rejects(guard.run(fail));
    clock = 62_000;
    await assert.rejects(guard.run(fail));
    assert.equal(lines.filter((l) => l.includes("within cooldown")).length, 2);
  });

  it("does not loop when the retry hits the same fatal again", async () => {
    const { guard, reopens } = makeGuard();
    const { op, calls } = flakyOp(99, new Error(INVALIDATED_MESSAGE));
    await assert.rejects(guard.run(op), /database has been invalidated/);
    assert.equal(calls(), 2, "exactly one retry");
    assert.equal(reopens(), 1, "the retry's failure does not trigger a second reopen");
  });
});

describe("SelfHealingDuckDBConnection (real DuckDB)", () => {
  it("serves queries, and survives a close — the mechanism a reopen rests on", async () => {
    const dir = await mkdtemp(join(tmpdir(), "obs-reopen-"));
    const db = new SelfHealingDuckDBConnection(
      { path: join(dir, "observability.duckdb") },
      { reapplySettings: async () => undefined },
    );
    try {
      await db.execute("CREATE TABLE t (id INTEGER)");
      await db.execute("INSERT INTO t VALUES (1), (2)");
      // The whole design leans on close() resetting the lazy-init state so the
      // NEXT call rebuilds the instance from the file. If a @mastra/duckdb
      // upgrade breaks that, this is the assertion that should fail.
      await db.close();
      const rows = await db.query<{ n: number }>("SELECT count(*)::INT AS n FROM t");
      assert.equal(Number(rows[0]!.n), 2);
    } finally {
      await db.close().catch(() => undefined);
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/**
 * Real DuckDB, real reopens. `error()` raises a message carrying DuckDB's
 * FATAL marker, which is the cheap deterministic way into the reopen path —
 * a genuine checkpoint fatal needs a multi-GB store.
 */
const FATAL_TRIGGER = "SELECT error('FATAL Error: simulated autocheckpoint failure')";

describe("SelfHealingDuckDBConnection reopen (real DuckDB)", () => {
  let dir: string;
  let dbPath: string;
  let lines: string[];

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "obs-reopen-real-"));
    dbPath = join(dir, "observability.duckdb");
    lines = [];
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function connect(overrides: Partial<SelfHealingOptions> = {}): SelfHealingDuckDBConnection {
    return new SelfHealingDuckDBConnection(
      { path: dbPath, memoryLimit: "256MiB", threads: 2 },
      {
        reapplySettings: async (db) => db.execute("SET threads = 2"),
        log: (line) => lines.push(line),
        ...overrides,
      },
    );
  }

  async function countOnDisk(path: string, table: string): Promise<number> {
    const db = new DuckDBConnection({ path });
    try {
      const rows = await db.query<{ n: bigint | number }>(`SELECT count(*) AS n FROM ${table}`);
      return Number(rows[0]?.n ?? 0);
    } finally {
      await db.close();
    }
  }

  const exists = (path: string) => stat(path).then(() => true, () => false);

  it("waits for running writes before closing, so none is lost", async () => {
    // 2026-10-19: closing under in-flight statements put two DuckDB
    // instances on one file. In the repro every write reported success and
    // 1.2M of 4.2M rows were missing on disk; in production node segfaulted.
    const db = connect();
    await db.execute(
      "CREATE TABLE t AS SELECT range AS id, md5(range::VARCHAR) AS v FROM range(200000)",
    );
    const writes = Array.from({ length: 6 }, (_, i) =>
      db.execute(
        `INSERT INTO t SELECT range + ${(i + 1) * 10_000_000}, md5(range::VARCHAR) FROM range(200000)`,
      ),
    );
    await assert.rejects(db.query(FATAL_TRIGGER), /FATAL Error/);
    // Statements that arrive mid-reopen wait for the new instance.
    const later = Array.from({ length: 3 }, (_, i) =>
      db.execute(`INSERT INTO t SELECT range + ${(i + 50) * 10_000_000}, 'later' FROM range(100000)`),
    );
    await Promise.all([...writes, ...later]);
    await db.close();

    assert.ok(lines.some((l) => l.includes("store reopened")), lines.join("\n"));
    assert.equal(await countOnDisk(dbPath, "t"), 200_000 + 6 * 200_000 + 3 * 100_000);
  });

  it("gives up without closing when a statement will not finish", async () => {
    const db = connect({ drainTimeoutMs: 20 });
    try {
      await db.execute("CREATE TABLE t AS SELECT range AS id FROM range(1000)");
      // Long enough to outlast the drain; the timeout is forwarded to DuckDB,
      // which interrupts it.
      const long = db.query("SELECT count(*) FROM range(100000000000)", [], 1_500);
      await new Promise((resolve) => setTimeout(resolve, 50));
      await assert.rejects(db.query(FATAL_TRIGGER), /FATAL Error/);
      await assert.rejects(long);
      assert.ok(
        lines.some((l) => l.includes("not closing under them")),
        lines.join("\n"),
      );
      // The instance was left alone, so the store still serves.
      const rows = await db.query<{ n: bigint | number }>("SELECT count(*) AS n FROM t");
      assert.equal(Number(rows[0]!.n), 1000);
    } finally {
      await db.close();
    }
  });

  it("quarantines a store a fresh instance cannot open, and rebuilds the schema", async () => {
    let reopening = false;
    let rebuilt = 0;
    const db: SelfHealingDuckDBConnection = connect({
      reapplySettings: async (conn) => {
        // The first reapply of the reopen fails — the dead-end store. The one
        // after the quarantine (a brand-new file) succeeds.
        if (reopening) {
          reopening = false;
          throw new Error("FATAL Error: Failed to create checkpoint (3.9 GiB/4.0 GiB used)");
        }
        await conn.execute("SET threads = 2");
      },
      rebuildSchema: async () => {
        rebuilt += 1;
        await db.execute("CREATE TABLE IF NOT EXISTS t (id BIGINT)");
      },
    });
    await db.execute("CREATE TABLE t AS SELECT range AS id FROM range(500)");
    await db.execute("CHECKPOINT");
    // The memo describes the store about to be retired.
    await writeFile(`${dbPath}.compact-state.json`, JSON.stringify({ lastFutileBytes: 7_868_002_304 }));

    reopening = true;
    await assert.rejects(db.query(FATAL_TRIGGER), /FATAL Error/);

    // Serving again, on an empty store with its tables.
    const rows = await db.query<{ n: bigint | number }>("SELECT count(*) AS n FROM t");
    assert.equal(Number(rows[0]!.n), 0);
    assert.equal(rebuilt, 1);
    await db.close();
    assert.ok(lines.some((l) => l.includes("QUARANTINED")), lines.join("\n"));
    // The history is kept for a post-mortem, and the stale memo is gone.
    assert.equal(await countOnDisk(`${dbPath}${QUARANTINE_SUFFIX}`, "t"), 500);
    assert.equal(await exists(`${dbPath}.compact-state.json`), false);
  });

  it("parks when no store can be stood up, then recovers on a later reopen", async () => {
    let clock = 0;
    let broken = false;
    let rebuilt = 0;
    const db: SelfHealingDuckDBConnection = connect({
      now: () => clock,
      cooldownMs: 60_000,
      reapplySettings: async (conn) => {
        if (broken) throw new Error("IO Error: disk is read-only");
        await conn.execute("SET threads = 2");
      },
      rebuildSchema: async () => {
        rebuilt += 1;
        await db.execute("CREATE TABLE IF NOT EXISTS t (id BIGINT)");
      },
    });
    await db.execute("CREATE TABLE t AS SELECT range AS id FROM range(500)");

    broken = true;
    await assert.rejects(db.query(FATAL_TRIGGER), /FATAL Error/);
    assert.ok(lines.some((l) => l.includes("reopen failed")), lines.join("\n"));

    // Parked: statements fail fast and open nothing — no file appears where
    // the quarantined store was, so no uncapped instance was created.
    await assert.rejects(db.query("SELECT 1"), ObservabilityStoreParkedError);
    await assert.rejects(
      db.executeTransaction([{ sql: "DELETE FROM t" }]),
      ObservabilityStoreParkedError,
    );
    assert.equal(await exists(dbPath), false);

    // The next permitted reopen fails too. It must not quarantine again: that
    // would replace the corpse holding the real history with an empty one.
    clock = 61_000;
    await assert.rejects(db.query("SELECT 1"), ObservabilityStoreParkedError);
    assert.equal(lines.filter((l) => l.includes("reopen failed")).length, 2, lines.join("\n"));
    assert.equal(await countOnDisk(`${dbPath}${QUARANTINE_SUFFIX}`, "t"), 500);

    // A reopen that works brings the store back — tables included — and the
    // parked statement is retried on it.
    broken = false;
    clock = 122_000;
    const rows = await db.query<{ n: bigint | number }>("SELECT count(*) AS n FROM t");
    assert.equal(Number(rows[0]!.n), 0);
    assert.equal(rebuilt, 1);
    await db.close();
  });
});
