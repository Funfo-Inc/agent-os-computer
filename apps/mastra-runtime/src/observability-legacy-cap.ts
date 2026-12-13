/**
 * Cap the span payloads written before the write-time cap existed.
 *
 * Since 2026-09-01 (runtime 0.73.0, span-attribute-trim.ts) every span's
 * `input`/`output` is cut to MAX_PAYLOAD_CHARS before it reaches the store.
 * Rows written earlier were not. Normally retention archives them within a
 * week, but on a store whose retention got stuck behind them they stay:
 * one agent computer still carried a 2026-08-31 flood day (inputs of ~550 KB
 * on thousands of rows) in October.
 *
 * Such rows can't be read in bulk inside the DuckDB budget. DuckDB scans up to
 * 2048 rows per vector, and a vector of 550 KB values is over a gigabyte before
 * any expression runs, so capping them in SQL doesn't help, and neither does a
 * smaller Parquet row group. Every bulk reader of that day fails on them: the
 * archive export (so retention skips the day forever), the boot compaction (so
 * the file never shrinks), and a trace lookup by id. All measured on a store
 * shaped like that computer's, at its 1 GiB budget and at the 512 MiB floor.
 *
 * What does fit is reading them one row at a time by `rowid`, which DuckDB
 * fetches directly instead of scanning. So each oversized legacy row is
 * rewritten on its own: insert a copy with `input`/`output` cut in the live
 * trimmer's format, then delete the original, a batch per transaction. An
 * UPDATE doesn't work, because it scans whole vectors like any bulk read, and
 * neither does a gappy `rowid IN (…)` list, which loses the direct fetch.
 * Single-row statements were the only shape that stayed inside the budget.
 *
 * The deleted originals stay physically in the file until it is rewritten,
 * and scans keep reading them. So this runs at boot, right before compaction
 * drops them, while there are no writers and no serving load on the box. When
 * there is nothing to do it costs one count over the timestamp column, which
 * is every boot once the legacy rows have been archived.
 *
 * Like compaction, this is housekeeping: it returns an outcome and never
 * throws, and a boot must never be blocked by it.
 */
import { stat } from "node:fs/promises";

import { DuckDBConnection } from "@mastra/duckdb";

import { invalidateCompactionMemo } from "./observability-compact.js";
import { MAX_PAYLOAD_CHARS } from "./span-attribute-trim.js";

/**
 * Rows stamped before this can predate the write-time cap: it shipped on
 * 2026-09-01, and a day of margin covers runtimes that took it up late that
 * day. Rows after it were capped on the way in, so only older ones are checked.
 */
export const LEGACY_PAYLOAD_CUTOFF = "2026-09-02";

/** Rows checked per `rowid` window. A window of capped rows reads ~2 × 64 KiB each. */
export const LEGACY_SCAN_WINDOW = 64;

/**
 * How long one boot spends on this. The rewrite commits as it goes, so a boot
 * that runs out of time leaves the rest for the next one. That computer's 2,520
 * oversized rows took ~35 s on a laptop SSD at its budget.
 */
export const LEGACY_CAP_BUDGET_MS = 4 * 60 * 1000;

/** The payload columns the write-time trimmer caps, and so the ones capped here. */
const CAPPED_COLUMNS = ["input", "output"] as const;

export type LegacyCapOutcome =
  | { status: "skipped"; reason: string }
  | {
      status: "capped";
      /** Rows rewritten with capped payloads. */
      rows: number;
      /** False when the time budget ran out before every legacy row was checked. */
      complete: boolean;
      ms: number;
    }
  | { status: "abandoned"; reason: string; rows: number };

function lengthOf(column: string): string {
  return `length(CAST(${column} AS VARCHAR))`;
}

/**
 * SQL for one column cut the way `truncatePayload` cuts it: the first three
 * quarters of the budget, a marker naming how much was dropped, the last
 * quarter. Stored as a JSON string, as the live trimmer's output is.
 */
export function cappedColumnSql(column: string, maxChars: number): string {
  const text = `CAST(${column} AS VARCHAR)`;
  const head = Math.floor(maxChars * 0.75);
  const tail = maxChars - head;
  return `CASE WHEN ${lengthOf(column)} > ${maxChars}
    THEN to_json(
      substr(${text}, 1, ${head})
      || '…[trimmed ' || CAST(${lengthOf(column)} - ${maxChars} AS VARCHAR) || ' chars]…'
      || substr(${text}, ${lengthOf(column)} - ${tail - 1}))
    ELSE ${column} END AS ${column}`;
}

/**
 * Rewrite every legacy span row whose `input` or `output` is over the cap.
 *
 * MUST be called before the store is opened for traffic: it opens its own
 * short-lived connection, like the compactor, and runs right before it.
 */
export async function capLegacySpanPayloads(
  dbPath: string,
  opts: {
    /** Budget for this connection, in MiB: the boot budget, like the compactor's. */
    memoryLimitMiB?: number;
    /** Spill budget, in GiB. */
    tempGiB?: number;
    maxChars?: number;
    cutoff?: string;
    budgetMs?: number;
    log?: (message: string) => void;
  } = {},
): Promise<LegacyCapOutcome> {
  const log = opts.log ?? (() => undefined);
  const maxChars = opts.maxChars ?? MAX_PAYLOAD_CHARS;
  const cutoff = opts.cutoff ?? LEGACY_PAYLOAD_CUTOFF;
  const budgetMs = opts.budgetMs ?? LEGACY_CAP_BUDGET_MS;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cutoff)) return { status: "skipped", reason: `invalid cutoff ${cutoff}` };

  const info = await stat(dbPath).catch(() => null);
  if (!info?.isFile()) return { status: "skipped", reason: "no store file" };

  const started = Date.now();
  let rows = 0;
  const db = new DuckDBConnection({ path: dbPath });
  try {
    const settings = ["SET threads = 2", "SET preserve_insertion_order = false"];
    if (opts.memoryLimitMiB) settings.push(`SET memory_limit = '${opts.memoryLimitMiB}MiB'`);
    if (opts.tempGiB) settings.push(`SET max_temp_directory_size = '${opts.tempGiB}GiB'`);
    await db.executeBatch(settings);

    const tables = await db.query<{ n: number | bigint }>(
      "SELECT count(*) AS n FROM duckdb_tables() WHERE table_name = 'span_events'",
    );
    if (Number(tables[0]?.n ?? 0) === 0) return { status: "skipped", reason: "no span table" };

    const before = `timestamp < TIMESTAMP '${cutoff} 00:00:00'`;
    const range = await db.query<{ lo: number | bigint | null; hi: number | bigint | null }>(
      `SELECT min(rowid) AS lo, max(rowid) AS hi FROM span_events WHERE ${before}`,
    );
    if (range[0]?.lo == null || range[0]?.hi == null) {
      return { status: "skipped", reason: "no legacy rows" };
    }
    const lo = Number(range[0].lo);
    // Rewritten rows are appended past `hi`; every window stops there, so the
    // walk never meets its own output.
    const hi = Number(range[0].hi);
    // A trimmed value still measures over the cap (the marker, and the JSON
    // escaping of the stored string), so recognise it by its marker instead:
    // ours from an earlier boot, and the live trimmer's on rows written the
    // day it shipped, which fall inside the cutoff's margin.
    const oversized = CAPPED_COLUMNS.map(
      (c) => `(${lengthOf(c)} > ${maxChars} AND CAST(${c} AS VARCHAR) NOT LIKE '%…[trimmed % chars]…%')`,
    ).join(" OR ");
    const capped = CAPPED_COLUMNS.map((c) => cappedColumnSql(c, maxChars)).join(", ");

    let complete = true;
    for (let from = lo; from <= hi; from += LEGACY_SCAN_WINDOW) {
      if (Date.now() - started > budgetMs) {
        complete = false;
        break;
      }
      // A rowid RANGE is fetched directly, so this reads at most one window of rows.
      const found = await db.query<{ id: number | bigint }>(
        `SELECT rowid AS id FROM span_events
         WHERE rowid >= ${from} AND rowid < ${Math.min(from + LEGACY_SCAN_WINDOW, hi + 1)}
           AND ${before} AND (${oversized})`,
      );
      if (found.length === 0) continue;
      const ids = found.map((r) => Number(r.id));
      await db.executeBatch([
        "BEGIN TRANSACTION",
        ...ids.map(
          (id) => `INSERT INTO span_events SELECT * REPLACE (${capped}) FROM span_events WHERE rowid = ${id}`,
        ),
        ...ids.map((id) => `DELETE FROM span_events WHERE rowid = ${id}`),
        "COMMIT",
      ]);
      rows += ids.length;
    }
    if (rows === 0) return { status: "skipped", reason: complete ? "no oversized legacy rows" : "budget spent" };

    await db.execute("CHECKPOINT");
    // The originals are now dead rows, which is exactly what compaction
    // reclaims. A futile-compaction memo measured the file with them live.
    await invalidateCompactionMemo(dbPath);
    const ms = Date.now() - started;
    log(
      `[observability-legacy-cap] capped ${rows} legacy span rows to ${maxChars} chars in ${ms}ms` +
        (complete ? "" : " (time budget spent; the rest continues next boot)"),
    );
    return { status: "capped", rows, complete, ms };
  } catch (error) {
    return {
      status: "abandoned",
      reason: error instanceof Error ? error.message : String(error),
      rows,
    };
  } finally {
    await db.close().catch(() => undefined);
  }
}
