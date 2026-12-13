/**
 * Observability store compaction.
 *
 * **Why.** DuckDB stores tables as fixed-size blocks in the database file. A
 * `DELETE` tombstones rows but leaves the blocks owned by the table, and the
 * file's high-water mark never comes down — DuckDB has no `VACUUM FULL`, and
 * `CHECKPOINT` only folds the WAL in. Measured on 1.5.2: deleting 90% of a
 * 133 MB table and checkpointing left the file at 133 MB, with
 * `pragma_database_size()` still reporting `free_blocks = 0`.
 *
 * That is what the nightly retention sweep runs into. It archives old days to
 * Parquet and deletes them, but the file only grows: one computer's went from 2.37 GB
 * to 3.97 GB across a single sweep on 2026-08-14, holding barely a week of
 * data. Retention bounds what a query SCANS; nothing bounded the FILE, so it
 * drifted back toward the DuckDB memory budget that OOMs the Traces page.
 *
 * **How.** The supported way to reclaim is to stop fighting the allocator:
 * copy the live rows into a brand-new database file, which allocates only what
 * the survivors need, then swap. `COPY FROM DATABASE` carries schema, indexes
 * and sequences (verified against 1.5.2, sequence `last_value` included), so
 * the replacement is not a lossy rebuild.
 *
 * **When.** At boot, before the store is opened for traffic. That is the one
 * moment with no concurrent writers, which makes the swap free of the
 * copy-then-lose-writes race an online compaction would have. Runtimes restart
 * often enough for this to bite: rollouts, and every wake from scale-to-zero.
 *
 * **Safety.** Nothing is destroyed until its replacement is verified — the same
 * doctrine as the archive lanes. Row counts are compared per table before the
 * swap, the original is only unlinked after the new file is in place, and any
 * failure leaves the original untouched and returns `abandoned` rather than
 * throwing. A boot must never be blocked by housekeeping.
 */
import { rename, rm, stat, readFile, writeFile } from "node:fs/promises";

import { DuckDBConnection } from "@mastra/duckdb";

/**
 * Below this the file is not worth rewriting — a few hundred MB costs a
 * DuckDB scan nothing, and boot should not pay for housekeeping that buys
 * nothing.
 */
export const COMPACT_MIN_BYTES = 256 * 1024 ** 2;

/**
 * Swap only when the rewrite is a real win. A file that is mostly LIVE data
 * compacts to about its own size; swapping then would burn a boot's worth of
 * copying every restart forever for no gain.
 */
export const COMPACT_MIN_SAVING = 0.3;

/**
 * After a rewrite that did not pay off, or did not finish, do not try again
 * until the file has grown by this much — otherwise every boot repeats the
 * same futile copy.
 */
export const COMPACT_RETRY_GROWTH = 1.25;

export type CompactionOutcome =
  | { status: "skipped"; reason: string; fileBytes: number }
  | {
      status: "compacted";
      fileBytes: number;
      newBytes: number;
      tables: { name: string; rows: number }[];
      ms: number;
    }
  | { status: "abandoned"; reason: string; fileBytes: number; newBytes?: number };

type CompactState = { lastFutileBytes?: number };

function statePath(dbPath: string): string {
  return `${dbPath}.compact-state.json`;
}

/**
 * Forget a recorded futile attempt.
 *
 * The memo means "a rewrite was measured to save under 30%, don't repeat it
 * until the file grows 1.25x". That is only sound while nothing has DELETEd
 * rows since the measurement — the whole premise is that the file is still
 * mostly live data. The archive sweep breaks that premise by design: it
 * deletes whole days, which is exactly what turns a futile rewrite into a
 * worthwhile one.
 *
 * Measured on one computer (2026-08-24): memo `{"lastFutileBytes":3033280512}`
 * written on 2026-08-21, before retention had ever completed there; then the
 * sweep archived 92 day-partitions and deleted their rows, and the next boot
 * still attempted nothing — compaction was suppressed until the file grew
 * another ~550 MB of new dead weight. Callers that delete rows call this so
 * the next boot re-measures against reality.
 */
export async function invalidateCompactionMemo(dbPath: string): Promise<void> {
  await rm(statePath(dbPath), { force: true }).catch(() => undefined);
}

async function readState(dbPath: string): Promise<CompactState> {
  try {
    return JSON.parse(await readFile(statePath(dbPath), "utf8")) as CompactState;
  } catch {
    return {};
  }
}

async function writeState(dbPath: string, state: CompactState): Promise<void> {
  await writeFile(statePath(dbPath), JSON.stringify(state), "utf8").catch(() => undefined);
}

async function fileBytesOf(path: string): Promise<number | null> {
  try {
    const info = await stat(path);
    return info.isFile() ? info.size : null;
  } catch {
    return null;
  }
}

/**
 * Worth attempting? Big enough to matter, and either never tried or grown
 * meaningfully since the last attempt that didn't pay off.
 */
export function shouldAttemptCompaction(
  fileBytes: number,
  lastFutileBytes: number | undefined,
  minBytes: number = COMPACT_MIN_BYTES,
): boolean {
  if (fileBytes < minBytes) return false;
  if (lastFutileBytes === undefined) return true;
  return fileBytes >= lastFutileBytes * COMPACT_RETRY_GROWTH;
}

/** Tables in the source database, as `schema.table`, quoted for use in SQL. */
async function listTables(
  db: DuckDBConnection,
  sourceCatalog: string,
): Promise<{ name: string; qualified: string }[]> {
  const rows = await db.query<{ schema_name: string; table_name: string }>(
    `SELECT schema_name, table_name FROM duckdb_tables()
     WHERE database_name = '${sourceCatalog.replaceAll("'", "''")}'`,
  );
  return rows.map((r) => ({
    name: `${r.schema_name}.${r.table_name}`,
    qualified: `"${r.schema_name.replaceAll('"', '""')}"."${r.table_name.replaceAll('"', '""')}"`,
  }));
}

async function countRows(db: DuckDBConnection, ref: string): Promise<number> {
  const rows = await db.query<{ n: number | bigint }>(`SELECT count(*) AS n FROM ${ref}`);
  return Number(rows[0]?.n ?? 0);
}

/**
 * Rewrite the observability store into a fresh file and swap it in.
 *
 * MUST be called before the store is opened for traffic — it opens its own
 * short-lived connection and closes it before touching the files on disk.
 * Returns an outcome rather than throwing: compaction is housekeeping, and a
 * runtime that can't compact must still boot.
 */
export async function compactObservabilityStore(
  dbPath: string,
  opts: {
    minBytes?: number;
    log?: (message: string) => void;
    /**
     * Budget for the compactor's own connection, in MiB. Left unset, DuckDB
     * sizes its buffer pool off the HOST's RAM — which in a container is not
     * the cgroup, so a 4 GB pod on a 6 GB host would hand this copy a budget
     * bigger than the box. That is the 2026-08-03 OOM-kill shape, and the
     * caller passes the boot budget precisely to keep it out of boot.
     */
    memoryLimitMiB?: number;
    /** Spill budget for the copy, in GiB. See `observabilityDuckDbTempGiB`. */
    tempGiB?: number;
  } = {},
): Promise<CompactionOutcome> {
  const log = opts.log ?? (() => undefined);
  const fileBytes = await fileBytesOf(dbPath);
  if (fileBytes === null) return { status: "skipped", reason: "no store file", fileBytes: 0 };

  const state = await readState(dbPath);
  if (!shouldAttemptCompaction(fileBytes, state.lastFutileBytes, opts.minBytes)) {
    return { status: "skipped", reason: "below threshold", fileBytes };
  }

  const candidatePath = `${dbPath}.compact`;
  // A candidate from a crashed earlier attempt is worthless — the source has
  // moved on since. Always start from a clean slate.
  await rm(candidatePath, { force: true }).catch(() => undefined);
  await rm(`${candidatePath}.wal`, { force: true }).catch(() => undefined);

  const started = Date.now();
  let db: DuckDBConnection | null = new DuckDBConnection({ path: dbPath });
  let tables: { name: string; rows: number }[] = [];
  try {
    const settings: string[] = [];
    if (opts.memoryLimitMiB) settings.push(`SET memory_limit = '${opts.memoryLimitMiB}MiB'`);
    if (opts.tempGiB) settings.push(`SET max_temp_directory_size = '${opts.tempGiB}GiB'`);
    if (settings.length) {
      // `COPY FROM DATABASE` streams, so it does not need the whole store
      // resident; the cap is here to bound the buffer pool, not the copy.
      settings.push("SET threads = 2", "SET preserve_insertion_order = false");
      await db.executeBatch(settings);
    }
    const catalogRows = await db.query<{ name: string }>(
      "SELECT current_database() AS name",
    );
    const sourceCatalog = catalogRows[0]?.name;
    if (!sourceCatalog) throw new Error("could not resolve source catalog");

    // Fold the WAL in first so the copy sees a fully materialised source and
    // the file we are about to replace has no pending tail.
    await db.execute("CHECKPOINT");

    const sourceTables = await listTables(db, sourceCatalog);
    if (sourceTables.length === 0) {
      return { status: "skipped", reason: "no tables", fileBytes };
    }
    const before = new Map<string, number>();
    for (const t of sourceTables) before.set(t.name, await countRows(db, t.qualified));

    const quotedCandidate = candidatePath.replaceAll("'", "''");
    const quotedSource = sourceCatalog.replaceAll('"', '""');
    await db.execute(`ATTACH '${quotedCandidate}' AS compacted`);
    await db.execute(`COPY FROM DATABASE "${quotedSource}" TO compacted`);
    await db.execute("CHECKPOINT compacted");

    // Verify BEFORE anything is destroyed: every table must carry over
    // exactly. A short copy means we keep the original and try again later.
    for (const t of sourceTables) {
      const after = await countRows(db, `compacted.${t.qualified}`);
      const expected = before.get(t.name) ?? 0;
      if (after !== expected) {
        throw new Error(`row mismatch on ${t.name}: ${expected} -> ${after}`);
      }
      tables.push({ name: t.name, rows: after });
    }
    await db.execute("DETACH compacted");
  } catch (error) {
    await db?.close().catch(() => undefined);
    await rm(candidatePath, { force: true }).catch(() => undefined);
    await rm(`${candidatePath}.wal`, { force: true }).catch(() => undefined);
    // A copy that failed fails the same way next boot: the store hasn't
    // changed. One agent computer spent ~70 s of every boot filling 4 GiB of
    // spill before giving up (2026-10-13). Remember it like a futile copy, so
    // the retry waits for the file to grow, or for rows to be deleted (the
    // archive sweep and the legacy cap both clear the memo).
    await writeState(dbPath, { lastFutileBytes: fileBytes });
    return {
      status: "abandoned",
      reason: error instanceof Error ? error.message : String(error),
      fileBytes,
    };
  }

  // Release the instance before touching the files: the swap must not happen
  // under an open handle.
  await db.close().catch(() => undefined);
  db = null;

  const newBytes = await fileBytesOf(candidatePath);
  if (newBytes === null) {
    return { status: "abandoned", reason: "candidate vanished", fileBytes };
  }
  if (newBytes > fileBytes * (1 - COMPACT_MIN_SAVING)) {
    // Mostly live data — rewriting it buys nothing. Remember the size so the
    // next boot doesn't repeat the copy for the same non-result.
    await rm(candidatePath, { force: true }).catch(() => undefined);
    await rm(`${candidatePath}.wal`, { force: true }).catch(() => undefined);
    await writeState(dbPath, { lastFutileBytes: fileBytes });
    log(
      `[observability-compact] skipped swap: ${(fileBytes / 1024 ** 2).toFixed(0)}MB -> ` +
        `${(newBytes / 1024 ** 2).toFixed(0)}MB is under the ${COMPACT_MIN_SAVING * 100}% bar`,
    );
    return { status: "abandoned", reason: "insufficient saving", fileBytes, newBytes };
  }

  const retiredPath = `${dbPath}.old`;
  try {
    await rm(retiredPath, { force: true }).catch(() => undefined);
    await rename(dbPath, retiredPath);
    try {
      await rename(candidatePath, dbPath);
    } catch (error) {
      // Put the original back rather than leave the runtime with no store.
      await rename(retiredPath, dbPath).catch(() => undefined);
      throw error;
    }
    // The old WAL belongs to the file we just retired. Leaving it in place
    // would have DuckDB try to replay it against the NEW file on open, which
    // is the one way this could corrupt rather than merely fail.
    await rm(`${dbPath}.wal`, { force: true }).catch(() => undefined);
    await rm(`${candidatePath}.wal`, { force: true }).catch(() => undefined);
    await rm(retiredPath, { force: true }).catch(() => undefined);
  } catch (error) {
    await rm(candidatePath, { force: true }).catch(() => undefined);
    return {
      status: "abandoned",
      reason: `swap failed: ${error instanceof Error ? error.message : String(error)}`,
      fileBytes,
      newBytes,
    };
  }

  // A successful compaction invalidates any futile-attempt memory.
  await writeState(dbPath, {});
  const ms = Date.now() - started;
  log(
    `[observability-compact] ${(fileBytes / 1024 ** 2).toFixed(0)}MB -> ` +
      `${(newBytes / 1024 ** 2).toFixed(0)}MB ` +
      `(${tables.reduce((n, t) => n + t.rows, 0)} rows across ${tables.length} tables, ${ms}ms)`,
  );
  return { status: "compacted", fileBytes, newBytes, tables, ms };
}
