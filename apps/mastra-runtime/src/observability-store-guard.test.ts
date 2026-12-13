import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { DuckDBConnection } from "@mastra/duckdb";

import {
  ensureObservabilityStoreUsable,
  QUARANTINE_SUFFIX,
  type StoreProbe,
} from "./observability-store-guard.js";

/**
 * The rungs are exercised two ways on purpose.
 *
 * The file-level consequences (what is renamed, what the runtime is left
 * holding) are tested against REAL DuckDB, because those are the parts that
 * would corrupt a tenant if they were wrong — a stale `.wal` surviving next to
 * a fresh store especially.
 *
 * The ladder itself is tested with an injected probe. A budget-exhaustion
 * failure cannot be provoked cheaply: a 3.87 GB WAL replayed fine under a
 * 512 MiB limit in a scratch repro, because DuckDB spilled instead of dying.
 * Pinning the test to whatever fixture happens to break today would also miss
 * the point — the guard escalates on ANY open failure precisely because this
 * store has produced four different signatures in three weeks.
 */

let dir: string;
let dbPath: string;

async function seedHealthyStore(): Promise<void> {
  const db = new DuckDBConnection({ path: dbPath });
  await db.execute("CREATE TABLE span_events (ts TIMESTAMP, traceId VARCHAR)");
  await db.execute("INSERT INTO span_events SELECT now(), md5(i::VARCHAR) FROM range(500) t(i)");
  await db.execute("CHECKPOINT");
  await db.close();
}

const BUDGETS = { servingBudgetMiB: 512, bootBudgetMiB: 2048, tempGiB: 4 };

/** A probe that fails until it is offered at least `threshold` MiB. */
function probeFailingBelow(threshold: number, calls: number[] = []): StoreProbe {
  return async ({ budgetMiB }) => {
    calls.push(budgetMiB);
    if (budgetMiB < threshold) throw new Error(`failed to pin block (${budgetMiB}MiB used)`);
  };
}

/**
 * A probe that fails its first `n` calls whatever the budget — i.e. the store
 * is the problem, not the budget, so only replacing the file helps.
 */
function probeFailingFirst(n: number, calls: number[] = []): StoreProbe {
  let seen = 0;
  return async ({ budgetMiB }) => {
    calls.push(budgetMiB);
    if (seen++ < n) throw new Error(`store is unopenable (${budgetMiB}MiB)`);
  };
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "obs-guard-test-"));
  dbPath = join(dir, "observability.duckdb");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("ensureObservabilityStoreUsable", () => {
  it("reports a fresh tenant's missing store as absent without touching disk", async () => {
    const outcome = await ensureObservabilityStoreUsable({ dbPath, ...BUDGETS });
    assert.equal(outcome.status, "absent");
    assert.equal(await stat(dbPath).then(() => true, () => false), false);
  });

  it("opens a healthy store at the serving budget and leaves it in place", async () => {
    await seedHealthyStore();
    const before = (await stat(dbPath)).size;

    const outcome = await ensureObservabilityStoreUsable({ dbPath, ...BUDGETS });

    assert.equal(outcome.status, "ok", JSON.stringify(outcome));
    assert.equal((await stat(dbPath)).size, before);
    assert.equal(await stat(`${dbPath}${QUARANTINE_SUFFIX}`).then(() => true, () => false), false);
  });

  it("escalates to the boot budget rather than giving up on the data", async () => {
    await seedHealthyStore();
    const calls: number[] = [];

    const outcome = await ensureObservabilityStoreUsable({
      dbPath,
      ...BUDGETS,
      probe: probeFailingBelow(1024, calls),
    });

    assert.equal(outcome.status, "recovered", JSON.stringify(outcome));
    if (outcome.status === "recovered") assert.equal(outcome.budgetMiB, 2048);
    // Serving budget first, then boot budget — never the reverse, and never
    // straight to quarantine.
    assert.deepEqual(calls, [512, 2048]);
    // The data survived: escalation must not be a disguised reset.
    assert.equal(await stat(`${dbPath}${QUARANTINE_SUFFIX}`).then(() => true, () => false), false);
    const db = new DuckDBConnection({ path: dbPath });
    const rows = await db.query<{ n: bigint | number }>("SELECT count(*) AS n FROM span_events");
    await db.close();
    assert.equal(Number(rows[0]?.n), 500);
  });

  it("quarantines a store no budget can open, and boots on an empty one", async () => {
    // Not a DuckDB file at all — the deterministic stand-in for "unopenable".
    await writeFile(dbPath, Buffer.alloc(64 * 1024, 0x41));

    const outcome = await ensureObservabilityStoreUsable({ dbPath, ...BUDGETS });

    assert.equal(outcome.status, "quarantined", JSON.stringify(outcome));
    if (outcome.status === "quarantined") {
      assert.equal(outcome.movedTo, `${dbPath}${QUARANTINE_SUFFIX}`);
    }
    // The bad bytes are preserved for a post-mortem, not deleted...
    const quarantined = await readFile(`${dbPath}${QUARANTINE_SUFFIX}`);
    assert.equal(quarantined.length, 64 * 1024);
    // ...and what the runtime will open in its place is a real, empty store.
    const db = new DuckDBConnection({ path: dbPath });
    await db.execute("CREATE TABLE probe (i INTEGER)");
    await db.close();
  });

  it("takes the WAL with the store it belongs to", async () => {
    // A WAL left at its original name would be replayed against the fresh
    // store — the one way quarantine could corrupt rather than merely reset.
    await writeFile(dbPath, Buffer.alloc(4096, 0x41));
    await writeFile(`${dbPath}.wal`, Buffer.alloc(4096, 0x42));

    const outcome = await ensureObservabilityStoreUsable({ dbPath, ...BUDGETS });

    assert.equal(outcome.status, "quarantined", JSON.stringify(outcome));
    assert.equal(await stat(`${dbPath}.wal`).then(() => true, () => false), false);
    assert.equal(
      await stat(`${dbPath}${QUARANTINE_SUFFIX}.wal`).then(() => true, () => false),
      true,
    );
  });

  it("drops the compaction memo of the store it retired", async () => {
    // 2026-10-19: the memo said 7.87 GB, so the fresh store would not
    // have been compacted before it reached 9.8 GB.
    await writeFile(dbPath, Buffer.alloc(4096, 0x41));
    await writeFile(`${dbPath}.compact-state.json`, JSON.stringify({ lastFutileBytes: 7_868_002_304 }));

    const outcome = await ensureObservabilityStoreUsable({ dbPath, ...BUDGETS });

    assert.equal(outcome.status, "quarantined", JSON.stringify(outcome));
    assert.equal(await stat(`${dbPath}.compact-state.json`).then(() => true, () => false), false);
  });

  it("keeps only the latest corpse so a sick box cannot fill its volume", async () => {
    await writeFile(`${dbPath}${QUARANTINE_SUFFIX}`, Buffer.alloc(8 * 1024 * 1024, 0x00));
    await writeFile(dbPath, Buffer.alloc(4096, 0x41));

    const outcome = await ensureObservabilityStoreUsable({ dbPath, ...BUDGETS });

    assert.equal(outcome.status, "quarantined", JSON.stringify(outcome));
    // The 8 MB predecessor was dropped, not kept alongside.
    assert.equal((await stat(`${dbPath}${QUARANTINE_SUFFIX}`)).size, 4096);
  });

  it("does not escalate when the boot budget adds nothing", async () => {
    await seedHealthyStore();
    const calls: number[] = [];

    const outcome = await ensureObservabilityStoreUsable({
      dbPath,
      servingBudgetMiB: 512,
      bootBudgetMiB: 512,
      tempGiB: 4,
      probe: probeFailingFirst(1, calls),
    });

    assert.equal(outcome.status, "quarantined", JSON.stringify(outcome));
    // One failed attempt, then the post-quarantine verification. No pointless
    // second try at the identical budget in between.
    assert.deepEqual(calls, [512, 512]);
  });

  it("reports an unwritable volume instead of pretending it recovered", async () => {
    await writeFile(dbPath, Buffer.alloc(4096, 0x41));

    const outcome = await ensureObservabilityStoreUsable({
      dbPath,
      ...BUDGETS,
      // Fails at every budget, including on the empty replacement.
      probe: async () => {
        throw new Error("IO Error: disk is read-only");
      },
    });

    assert.equal(outcome.status, "unusable", JSON.stringify(outcome));
  });

  it("never throws, whatever the probe does", async () => {
    await writeFile(dbPath, Buffer.alloc(4096, 0x41));
    // A boot must not die of housekeeping — including on a non-Error throw.
    const outcome = await ensureObservabilityStoreUsable({
      dbPath,
      ...BUDGETS,
      probe: async () => {
        throw "not an Error object";
      },
    });
    assert.equal(outcome.status, "unusable", JSON.stringify(outcome));
  });
});
