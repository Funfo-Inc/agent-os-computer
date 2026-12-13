/**
 * Boot guard for the observability store.
 *
 * **Why.** Everything else in this family bounds what the store costs while the
 * runtime is SERVING. Nothing bounded what it costs to OPEN, and on 2026-08-21
 * that took a whole tenant down: one agent computer crash-looped every ~9 seconds
 * with
 *
 *     FATAL Error: Transaction COMMIT succeeded and is durable, but the
 *     autocheckpoint failed. Reopen the database instance to recover. Failed to
 *     create checkpoint because of error: failed to pin block of size 256.0 KiB
 *     (511.7 MiB/512.0 MiB used)
 *
 * DuckDB opens the file, replays the WAL, commits, then autocheckpoints — and
 * the checkpoint did not fit the box's 512 MiB serving budget. "Reopen the
 * database instance to recover" is a dead end: every reopen replays the same
 * WAL and fails identically. `createRuntimeState` is a top-level `await` in
 * server.ts, so its rejection exits the process, the entrypoint restarts it two
 * seconds later, and the tenant serves `503 no healthy upstream` forever. An
 * hour of total outage, caused by housekeeping data nobody would miss.
 *
 * **The asymmetry this exploits.** `memory_limit` is instance-global in DuckDB,
 * so the serving budget cannot simply be raised — a number generous enough to
 * open a pathological store would still be in force at 3 a.m. with two
 * Chromiums resident, which is the OOM-kill the budget exists to prevent. But
 * boot is different: no agent, browser or background run exists yet, so the box
 * is as empty as it will ever be. A SEPARATE, short-lived connection can
 * therefore be generous exactly once, prove the store opens, fold the WAL, and
 * close again before traffic starts. That is what recovered that computer by
 * hand (512 MiB -> 2048 MiB, then back down); this does it automatically.
 *
 * **The ladder.** Open + `CHECKPOINT` at the serving budget; on any failure
 * retry on a FRESH connection at `observabilityDuckDbBootMemoryMiB`; if that
 * fails too, move the file aside and let DuckDB create an empty one. Escalation
 * is triggered by any error rather than by matching DuckDB's message: this file
 * has produced four materially different failure signatures in three weeks
 * (see docs/observability.md), and a guard that only recognises the last one is
 * a guard that will miss the next one.
 *
 * **Losing traces beats losing the tenant.** Quarantine is a real cost — the
 * tenant's trace and log history is what goes — so it is the last rung, taken
 * only after the generous retry has failed. Weighed against a runtime that
 * cannot start at all, on data that is retention-capped at 7 days anyway, it is
 * not a close call. The file is renamed rather than deleted so an operator can
 * still post-mortem it, and the previous quarantine is dropped first so a
 * repeatedly-sick box cannot fill its volume with corpses.
 */
import { rename, rm, stat } from "node:fs/promises";

import { DuckDBConnection } from "@mastra/duckdb";

import { invalidateCompactionMemo } from "./observability-compact.js";

/** Suffix for a store moved aside because it could not be opened. */
export const QUARANTINE_SUFFIX = ".unusable";

export type StoreGuardOutcome =
  /** No store yet — a fresh tenant, or one we just quarantined clean. */
  | { status: "absent" }
  /** Opened and checkpointed at the ordinary serving budget. */
  | { status: "ok"; ms: number }
  /** Needed the raised boot budget; the WAL is now folded in. */
  | { status: "recovered"; budgetMiB: number; ms: number }
  /** Could not be opened at any budget; moved aside, empty store in its place. */
  | { status: "quarantined"; movedTo: string | null; reason: string; ms: number }
  /**
   * Could not be opened AND could not be moved aside — the volume itself is
   * unwritable. Nothing this layer can do: LibSQL lives on the same disk, so
   * the box has a bigger problem than its traces. Reported, not thrown, so the
   * caller decides.
   */
  | { status: "unusable"; reason: string; ms: number };

/**
 * Open the store at `budgetMiB` and fold its WAL in. Throws if DuckDB cannot.
 *
 * Every attempt gets its OWN connection, deliberately: a DuckDB instance that
 * has hit a FATAL stays fatal for the rest of its life ("Reopen the database
 * instance to recover"), so retrying on the same handle would only re-report
 * the first failure.
 */
export type StoreProbe = (input: {
  dbPath: string;
  budgetMiB: number;
  tempGiB: number;
}) => Promise<void>;

const openAndCheckpoint: StoreProbe = async ({ dbPath, budgetMiB, tempGiB }) => {
  const db = new DuckDBConnection({ path: dbPath });
  try {
    // Same settings the serving connection uses (agents.ts `capObservabilityDb`)
    // so this attempt proves the real thing will work, not an easier variant.
    await db.executeBatch([
      `SET memory_limit = '${budgetMiB}MiB'`,
      "SET threads = 2",
      `SET max_temp_directory_size = '${tempGiB}GiB'`,
      "SET preserve_insertion_order = false",
    ]);
    // The expensive half. Opening alone replays the WAL lazily; CHECKPOINT is
    // what forces the fold that failed in the incident, and doing it here —
    // under a budget we control, on a connection we are about to throw away —
    // means the serving connection inherits a store with nothing left to do.
    await db.execute("CHECKPOINT");
  } finally {
    await db.close().catch(() => undefined);
  }
};

function reasonOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.split("\n")[0]!.slice(0, 300);
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

/**
 * Move the store at `dbPath` aside, WAL with it, so the next open creates an
 * empty one in its place. Returns where it went, or `null` when it could only
 * be deleted. Throws when it could be neither moved nor deleted — the volume
 * is the problem then.
 *
 * Shared by the boot ladder below and the serving-time reopen
 * (observability-reopen.ts). The caller MUST hold no open instance on the file.
 */
export async function quarantineObservabilityStore(dbPath: string): Promise<string | null> {
  const quarantinePath = `${dbPath}${QUARANTINE_SUFFIX}`;
  let movedTo: string | null = null;
  try {
    // Only ever keep the most recent corpse.
    await rm(quarantinePath, { force: true });
    await rm(`${quarantinePath}.wal`, { force: true });
    await rename(dbPath, quarantinePath);
    movedTo = quarantinePath;
  } catch (error) {
    // Renaming is preferable (it preserves evidence) but not essential.
    // Deleting still gets the tenant booting, which is the point.
    try {
      await rm(dbPath, { force: true });
    } catch (removeError) {
      throw new Error(`${reasonOf(error)} / ${reasonOf(removeError)}`);
    }
  }

  // CRITICAL: the WAL belongs to the file we just retired. Left at its original
  // name DuckDB would replay it against the brand-new store — the one way this
  // could corrupt rather than merely fail (same hazard the compaction swap
  // guards against).
  await rename(`${dbPath}.wal`, `${quarantinePath}.wal`).catch(() =>
    rm(`${dbPath}.wal`, { force: true }).catch(() => undefined),
  );
  // The compaction memo measured the file we just retired. Left behind, it
  // holds compaction of the new store off until that store outgrows 1.25x the
  // corpse: one computer's memo said 7.87 GB on 2026-10-19, so its fresh store
  // would not have been compacted before 9.8 GB.
  await invalidateCompactionMemo(dbPath);
  return movedTo;
}

/**
 * Guarantee the observability store at `dbPath` can be opened for traffic.
 *
 * On return the path is either openable or gone (so DuckDB will make a fresh
 * one) — except for `unusable`, which means the volume is broken. Never throws:
 * a boot must not die of housekeeping, which is the entire lesson of the
 * incident above.
 */
export async function ensureObservabilityStoreUsable(input: {
  dbPath: string;
  servingBudgetMiB: number;
  bootBudgetMiB: number;
  tempGiB: number;
  log?: (message: string) => void;
  /** Injected by tests; defaults to a real DuckDB open + CHECKPOINT. */
  probe?: StoreProbe;
}): Promise<StoreGuardOutcome> {
  const { dbPath, servingBudgetMiB, bootBudgetMiB, tempGiB } = input;
  const log = input.log ?? (() => undefined);
  const probe = input.probe ?? openAndCheckpoint;
  const started = Date.now();

  if (!(await exists(dbPath))) return { status: "absent" };

  try {
    await probe({ dbPath, budgetMiB: servingBudgetMiB, tempGiB });
    return { status: "ok", ms: Date.now() - started };
  } catch (error) {
    log(
      `[observability-guard] store did not open at the serving budget ` +
        `(${servingBudgetMiB}MiB): ${reasonOf(error)}`,
    );
  }

  // Rung two: the same work, once, with the box's boot-time generosity.
  if (bootBudgetMiB > servingBudgetMiB) {
    try {
      await probe({ dbPath, budgetMiB: bootBudgetMiB, tempGiB });
      log(
        `[observability-guard] store recovered at the boot budget ` +
          `(${bootBudgetMiB}MiB); WAL folded in, serving budget restored`,
      );
      return { status: "recovered", budgetMiB: bootBudgetMiB, ms: Date.now() - started };
    } catch (error) {
      log(
        `[observability-guard] store did not open at the boot budget ` +
          `(${bootBudgetMiB}MiB) either: ${reasonOf(error)}`,
      );
    }
  }

  // Rung three: give up on the data so the tenant can boot.
  const reason = `unopenable at ${servingBudgetMiB}MiB and ${bootBudgetMiB}MiB`;
  let movedTo: string | null;
  try {
    movedTo = await quarantineObservabilityStore(dbPath);
  } catch (error) {
    const why = reasonOf(error);
    log(`[observability-guard] could not move OR delete the store: ${why}`);
    return { status: "unusable", reason: why, ms: Date.now() - started };
  }

  log(
    `[observability-guard] QUARANTINED the observability store (${reason}); ` +
      `${movedTo ? `moved to ${movedTo}` : "deleted"} and starting empty — ` +
      `this tenant's trace and log history is gone, agents are unaffected`,
  );

  // Prove the replacement works. If a brand-new file cannot be opened either,
  // the volume is the problem and the caller should hear about it.
  try {
    await probe({ dbPath, budgetMiB: servingBudgetMiB, tempGiB });
  } catch (error) {
    return { status: "unusable", reason: reasonOf(error), ms: Date.now() - started };
  }
  return { status: "quarantined", movedTo, reason, ms: Date.now() - started };
}
