/**
 * Observability archive: bounded hot store + day-partitioned Parquet on R2.
 *
 * The observability DuckDB is event-sourced (append-only `*_events` tables;
 * spans are reconstructed per (traceId, spanId) at read time), so query cost
 * tracks TOTAL store size, not the requested window — one computer's 3.1 GB
 * store outgrew the 512 MiB DuckDB budget and every trace query failed. The
 * sweep keeps the hot store bounded: day partitions older than the retention
 * window are exported to Parquet (raw event rows, schema-faithful — immune to
 * reconstruction-logic drift), uploaded via a control-plane-presigned PUT,
 * and only then deleted. See docs/plans/observability-history.md.
 *
 * The control plane orchestrates (it owns R2 credentials and the partition
 * manifest); this module only ever sees presigned URLs — consistent with the
 * storage boundary.
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DuckDBConnection } from "@mastra/duckdb";

import { invalidateCompactionMemo } from "./observability-compact.js";

/** Event tables the sweep bounds, keyed by the archive domain name. */
export const ARCHIVE_DOMAINS = {
  spans: "span_events",
  metrics: "metric_events",
  logs: "log_events",
  scores: "score_events",
  feedback: "feedback_events",
} as const;

export type ArchiveDomain = keyof typeof ARCHIVE_DOMAINS;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function assertDay(day: string): void {
  if (!DAY_RE.test(day)) throw new Error(`invalid day: ${day}`);
}

function assertDomain(domain: string): asserts domain is ArchiveDomain {
  if (!(domain in ARCHIVE_DOMAINS)) throw new Error(`invalid domain: ${domain}`);
}

/** Days (UTC, by event timestamp) with rows older than `before`, per domain. */
export async function planArchive(
  db: DuckDBConnection,
  before: string,
): Promise<Record<ArchiveDomain, { day: string; rows: number }[]>> {
  assertDay(before);
  const out = {} as Record<ArchiveDomain, { day: string; rows: number }[]>;
  for (const [domain, table] of Object.entries(ARCHIVE_DOMAINS)) {
    const rows = await db.query<{ day: string; n: number | bigint }>(
      `SELECT strftime(timestamp, '%Y-%m-%d') AS day, count(*) AS n
       FROM ${table}
       WHERE timestamp < DATE '${before}'
       GROUP BY 1 ORDER BY 1`,
    );
    out[domain as ArchiveDomain] = rows.map((r) => ({ day: String(r.day), rows: Number(r.n) }));
  }
  return out;
}

/**
 * Export one (domain, day) partition to Parquet, upload it to the presigned
 * URL, verify, and only then delete the exported rows. A crash between upload
 * and delete leaves the day in place — the next sweep re-exports to the same
 * key (overwrite-idempotent) and retries the delete.
 */
export async function exportArchiveDay(
  db: DuckDBConnection,
  input: { domain: string; day: string; putUrl: string },
): Promise<{ rows: number; bytes: number }> {
  assertDomain(input.domain);
  assertDay(input.day);
  const table = ARCHIVE_DOMAINS[input.domain];
  const window = `timestamp >= DATE '${input.day}' AND timestamp < DATE '${input.day}' + INTERVAL 1 DAY`;

  const countRows = await db.query<{ n: number | bigint }>(
    `SELECT count(*) AS n FROM ${table} WHERE ${window}`,
  );
  const rows = Number(countRows[0]?.n ?? 0);
  if (rows === 0) return { rows: 0, bytes: 0 };

  const dir = await mkdtemp(join(tmpdir(), "obs-archive-"));
  const file = join(dir, `${input.domain}-${input.day}.parquet`);
  try {
    // No ORDER BY: an explicit sort has to materialise the whole day before a
    // row group can be written, and on-disk order buys nothing — `queryArchive`
    // reads partitions back through `arg_max(..., timestamp)` and applies its
    // own ORDER BY, so the reconstruction is identical either way.
    //
    // Measured, so the limits are honest: on a 20k-row day carrying ~641 MB of
    // payload under a 512 MiB budget, the sorted form dies with the buffer pool
    // completely full (`failed to pin block of size 256.0 KiB
    // (511.7 MiB/512.0 MiB used)` — exactly what two agent computers hit
    // on 2026-08-23), while this form gets to 385 MB before failing on its own
    // allocation. So dropping the sort RAISES the size of day that exports
    // successfully; it does NOT remove the ceiling. A day whose payloads exceed
    // the budget still cannot be written by a single COPY, and fixing that
    // needs sub-day chunking (multiple partitions per day), which the manifest
    // does not model yet. Until then such a day is skipped and reported rather
    // than blocking the workspace — see `sweepTenant` in the control plane.
    await db.execute(
      `COPY (SELECT * FROM ${table} WHERE ${window})
       TO '${file.replaceAll("'", "''")}' (FORMAT parquet, COMPRESSION zstd)`,
    );
    const bytes = await readFile(file);
    const res = await fetch(input.putUrl, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: bytes,
    });
    if (!res.ok) {
      throw new Error(`archive upload failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
    }
    await db.execute(`DELETE FROM ${table} WHERE ${window}`);
    await db.execute("CHECKPOINT");
    // Rows just left the store, so any recorded futile-compaction memo is
    // measuring a file that no longer exists in that shape — drop it so the
    // next boot re-measures. Resolved from the connection itself rather than
    // threaded through the route; an in-memory db (tests) has no file and no
    // memo, and the empty path resolves to a no-op rm.
    await db
      .query<{ path: string | null }>(
        "SELECT path FROM duckdb_databases() WHERE database_name = current_database()",
      )
      .then((rows) => {
        const dbPath = rows[0]?.path;
        return dbPath ? invalidateCompactionMemo(dbPath) : undefined;
      })
      .catch(() => undefined);
    return { rows, bytes: bytes.byteLength };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Reconstruction over archived partitions, mirroring the live store's shape:
 * latest non-null value per column by event timestamp (`arg_max`), startedAt
 * from the earliest `start` event. Only the columns the audit surfaces need.
 *
 * `payloadCap` truncates the JSON payload columns BEFORE aggregation: the
 * arg_max state holds one candidate payload per (traceId, spanId) group, so
 * megabyte-scale span inputs (the 2026-07 pathological era) otherwise blow
 * the 512 MiB budget on any list query touching them — measured live on one
 * busy computer's backlog. The list view only ever previews payloads (~160 chars);
 * trace mode passes `null` (full payloads) but prunes to ONE trace's groups.
 *
 * `rootsOnly` reconstructs just the root spans, picked by their `start` event
 * first — the list only ever shows roots, and the live list has done the same
 * since 0.145.0 (`payloadFreeRootsCte`). Without it the arg_max state held a
 * capped payload for EVERY span in the range: ~6 processor spans per model
 * step, ~50k spans a busy day. Five of one computer's recovered 2026-10-14…19 days
 * (850 MiB of payload after the 0.153.0 trim) failed a one-page list at the
 * 1 GiB serving budget; each day on its own fit.
 */
const SPAN_RECONSTRUCT = (
  parquetList: string,
  payloadCap: number | null,
  rootsOnly = false,
) => {
  const p = (col: string) =>
    payloadCap === null ? col : `substr(CAST(${col} AS VARCHAR), 1, ${payloadCap}) AS ${col}`;
  const source = `read_parquet([${parquetList}], union_by_name = true)`;
  const roots = rootsOnly
    ? `WHERE (traceId, spanId) IN (
         SELECT traceId, spanId FROM ${source}
         WHERE eventType = 'start' AND parentSpanId IS NULL
       )`
    : "";
  return `
  SELECT
    traceId,
    spanId,
    arg_max(name, timestamp) FILTER (WHERE name IS NOT NULL) AS name,
    arg_max(spanType, timestamp) FILTER (WHERE spanType IS NOT NULL) AS spanType,
    arg_max(parentSpanId, timestamp) FILTER (WHERE parentSpanId IS NOT NULL) AS parentSpanId,
    coalesce(min(timestamp) FILTER (WHERE eventType = 'start'), min(timestamp)) AS startedAt,
    arg_max(endedAt, timestamp) FILTER (WHERE endedAt IS NOT NULL) AS endedAt,
    arg_max(entityType, timestamp) FILTER (WHERE entityType IS NOT NULL) AS entityType,
    arg_max(entityId, timestamp) FILTER (WHERE entityId IS NOT NULL) AS entityId,
    arg_max(entityName, timestamp) FILTER (WHERE entityName IS NOT NULL) AS entityName,
    arg_max(input, timestamp) FILTER (WHERE input IS NOT NULL) AS input,
    arg_max(output, timestamp) FILTER (WHERE output IS NOT NULL) AS output,
    arg_max(error, timestamp) FILTER (WHERE error IS NOT NULL) AS error,
    arg_max(attributes, timestamp) FILTER (WHERE attributes IS NOT NULL) AS attributes,
    arg_max(metadata, timestamp) FILTER (WHERE metadata IS NOT NULL) AS metadata
  FROM (
    SELECT eventType, timestamp, traceId, spanId, name, spanType, parentSpanId,
           endedAt, entityType, entityId, entityName,
           ${p("input")}, ${p("output")}, ${p("error")}, ${p("attributes")}, ${p("metadata")}
    FROM ${source}
    ${roots}
  )
  GROUP BY traceId, spanId
`;
};

/** Preview budget per payload column in list mode — plenty for the 160-char
 *  UI preview and for status/error detection, tiny for aggregate state. */
const LIST_PAYLOAD_CAP = 4000;

export type ArchiveSpan = {
  traceId: string;
  spanId: string;
  name: string | null;
  spanType: string | null;
  parentSpanId: string | null;
  startedAt: string | null;
  endedAt: string | null;
  entityType: string | null;
  entityId: string | null;
  entityName: string | null;
  status: "success" | "error" | "running";
  input?: unknown;
  output?: unknown;
  error?: unknown;
  attributes?: unknown;
  metadata?: unknown;
};

export type ArchiveQueryInput = {
  getUrls: string[];
  mode: "list" | "trace";
  /** list mode: filter to root spans of this entity type (default "agent"). */
  entityType?: string;
  /** trace mode: the trace to fetch in full. */
  traceId?: string;
  /** list mode: ISO bounds applied to startedAt after reconstruction. */
  start?: string;
  end?: string;
  /** list mode: filter by reconstructed status. */
  status?: "success" | "error" | "running";
  page?: number;
  perPage?: number;
};

const MAX_PARTITIONS_PER_QUERY = 62;

/**
 * Query archived partitions: download the presigned Parquet files to a temp
 * dir (day partitions are single-digit MB — no remote-read extension needed),
 * reconstruct spans, filter, and page. Runs on the same capped connection as
 * the hot store, so a pathological request errors instead of harming the box.
 */
export async function queryArchive(
  db: DuckDBConnection,
  input: ArchiveQueryInput,
): Promise<{ spans: ArchiveSpan[]; pagination: { total: number; page: number; perPage: number } }> {
  if (input.getUrls.length === 0) {
    return { spans: [], pagination: { total: 0, page: 0, perPage: input.perPage ?? 50 } };
  }
  if (input.getUrls.length > MAX_PARTITIONS_PER_QUERY) {
    throw new Error(`too many partitions (${input.getUrls.length} > ${MAX_PARTITIONS_PER_QUERY})`);
  }
  const page = Math.max(0, input.page ?? 0);
  const perPage = Math.min(200, Math.max(1, input.perPage ?? 50));

  const dir = await mkdtemp(join(tmpdir(), "obs-query-"));
  try {
    const files: string[] = [];
    for (const [i, getUrl] of input.getUrls.entries()) {
      const res = await fetch(getUrl);
      if (!res.ok) throw new Error(`partition fetch failed: ${res.status}`);
      const file = join(dir, `p${i}.parquet`);
      await writeFile(file, Buffer.from(await res.arrayBuffer()));
      files.push(file);
    }
    const parquetList = files.map((f) => `'${f.replaceAll("'", "''")}'`).join(", ");
    const base =
      input.mode === "list"
        ? SPAN_RECONSTRUCT(parquetList, LIST_PAYLOAD_CAP, true)
        : SPAN_RECONSTRUCT(parquetList, null);

    if (input.mode === "trace") {
      if (!input.traceId) throw new Error("traceId required for trace mode");
      const rows = await db.query<Record<string, unknown>>(
        `SELECT * FROM (${base}) WHERE traceId = ? ORDER BY startedAt ASC`,
        [input.traceId],
      );
      const spans = rows.map(toArchiveSpan);
      return { spans, pagination: { total: spans.length, page: 0, perPage: spans.length } };
    }

    const entityType = input.entityType ?? "agent";
    const bounds: string[] = [];
    if (input.start) bounds.push(`startedAt >= TIMESTAMP '${toSqlTimestamp(input.start)}'`);
    if (input.end) bounds.push(`startedAt <= TIMESTAMP '${toSqlTimestamp(input.end)}'`);
    if (input.status === "error") bounds.push("error IS NOT NULL");
    else if (input.status === "success") bounds.push("error IS NULL AND endedAt IS NOT NULL");
    else if (input.status === "running") bounds.push("error IS NULL AND endedAt IS NULL");
    const where = [
      "parentSpanId IS NULL",
      "entityType = ?",
      ...bounds,
    ].join(" AND ");
    const totalRows = await db.query<{ n: number | bigint }>(
      `SELECT count(*) AS n FROM (${base}) WHERE ${where}`,
      [entityType],
    );
    const rows = await db.query<Record<string, unknown>>(
      `SELECT traceId, spanId, name, spanType, parentSpanId, startedAt, endedAt,
              entityType, entityId, entityName, input, error, attributes, metadata
       FROM (${base}) WHERE ${where}
       ORDER BY startedAt DESC
       LIMIT ${perPage} OFFSET ${page * perPage}`,
      [entityType],
    );
    return {
      spans: rows.map(toArchiveSpan),
      pagination: { total: Number(totalRows[0]?.n ?? 0), page, perPage },
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** ISO-ish input → DuckDB timestamp literal (UTC, second precision). */
function toSqlTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new Error(`invalid timestamp: ${iso}`);
  return d.toISOString().replace("T", " ").replace(/\.\d+Z$/, "");
}

function toArchiveSpan(row: Record<string, unknown>): ArchiveSpan {
  const endedAt = row.endedAt ? toIso(row.endedAt) : null;
  const hasError = row.error != null && String(row.error) !== "null";
  return {
    traceId: String(row.traceId),
    spanId: String(row.spanId),
    name: strOrNull(row.name),
    spanType: strOrNull(row.spanType),
    parentSpanId: strOrNull(row.parentSpanId),
    startedAt: row.startedAt ? toIso(row.startedAt) : null,
    endedAt,
    entityType: strOrNull(row.entityType),
    entityId: strOrNull(row.entityId),
    entityName: strOrNull(row.entityName),
    // Same tri-state the live lane computes: error recorded → error; never
    // ended → running (in an archive that means "died mid-run"); else success.
    status: hasError ? "error" : endedAt ? "success" : "running",
    ...(row.input !== undefined ? { input: parseMaybeJson(row.input) } : {}),
    ...(row.output !== undefined ? { output: parseMaybeJson(row.output) } : {}),
    ...(hasError ? { error: parseMaybeJson(row.error) } : {}),
    ...(row.attributes !== undefined ? { attributes: parseMaybeJson(row.attributes) } : {}),
    ...(row.metadata !== undefined ? { metadata: parseMaybeJson(row.metadata) } : {}),
  };
}

function strOrNull(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function toIso(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  const d = new Date(String(v).replace(" ", "T") + (String(v).endsWith("Z") ? "" : "Z"));
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
}

function parseMaybeJson(v: unknown): unknown {
  if (typeof v !== "string") return v;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
}
