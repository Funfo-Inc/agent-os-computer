/**
 * The Traces LIST over the live store, with payloads kept OUT of the
 * aggregation entirely.
 *
 * **Why this exists.** The stock list reconstruction (`listTraces`) aggregates
 * every payload column in full: `arg_max(input, timestamp)` holds one complete
 * candidate payload per (traceId, spanId) group while the scan runs. A page of
 * 25 roots whose spans carry megabyte-to-tens-of-MB inputs (OCR images, agent
 * message arrays) therefore needs payloads × page-size of working memory — on
 * one computer that blew the 512 MiB budget with `failed to pin block` for ANY
 * page size above 1, on a table holding barely a dozen traces (2026-08-18).
 *
 * Truncating inside the aggregation (`substr` before `arg_max`, the archive
 * lane's LIST_PAYLOAD_CAP recipe) is NOT sufficient here: the scan
 * materializes each vector's payload values before the projection truncates
 * them, so huge rows that share a vector still spike past the budget —
 * reproduced in this module's test. Hence two phases:
 *
 *  1. Reconstruct the page WITHOUT payload columns. Status needs only
 *     existence (`bool_or(error IS NOT NULL)`), which reads validity masks,
 *     never values. This phase's memory is bounded by row-metadata alone.
 *  2. For each row of the page (≤200), fetch its truncated `input`/`error`
 *     preview with a single-group query. The transient cost is one trace's
 *     payload values at a time — the irreducible floor, since a value must be
 *     read to be truncated.
 *
 * The trace DETAIL view keeps the stock full-payload path: it prunes to one
 * trace's groups, which is the same bargain the archive's trace mode makes.
 */
import type { DuckDBConnection } from "@mastra/duckdb";

/**
 * Per-payload preview caps. `input` gets enough rope that a typical
 * chat-message array still parses back to JSON (the UI then previews the
 * latest USER message, not the head of the serialized array); only
 * pathological payloads degrade to a raw-prefix preview. `error` is far
 * smaller by nature.
 */
export const LIVE_LIST_INPUT_CAP = 65536;
export const LIVE_LIST_ERROR_CAP = 4096;

export type LiveTraceStatus = "success" | "error" | "running";

export type LiveTraceListInput = {
  /** ISO bounds on the root span's start timestamp. */
  start: string;
  end: string;
  page: number;
  perPage: number;
  direction: "ASC" | "DESC";
  status?: LiveTraceStatus;
};

/** Shaped like the stock listTraces spans — the audit route consumes both. */
export type LiveTraceSpan = {
  traceId: string;
  spanId: string;
  parentSpanId: null;
  name: string | null;
  spanType: string | null;
  startedAt: string | null;
  endedAt: string | null;
  status: LiveTraceStatus;
  entityType: string | null;
  entityId: string | null;
  entityName: string | null;
  userId: string | null;
  resourceId: string | null;
  sessionId: string | null;
  threadId: string | null;
  input?: unknown;
  error?: unknown;
};

export async function listLiveTraces(
  db: DuckDBConnection,
  input: LiveTraceListInput,
): Promise<{
  spans: LiveTraceSpan[];
  pagination: { total: number; page: number; perPage: number; hasMore: boolean };
}> {
  const page = Math.max(0, Math.trunc(input.page));
  const perPage = Math.min(200, Math.max(1, Math.trunc(input.perPage)));
  const direction = input.direction === "ASC" ? "ASC" : "DESC";
  const start = toSqlTimestamp(input.start);
  const end = toSqlTimestamp(input.end);

  const statusWhere =
    input.status === "error"
      ? "WHERE hasError"
      : input.status === "success"
        ? "WHERE NOT hasError AND endedAt IS NOT NULL"
        : input.status === "running"
          ? "WHERE NOT hasError AND endedAt IS NULL"
          : "";

  // Phase 1: root candidates bound by the start-event timestamp window, then a
  // PAYLOAD-FREE reconstruction restricted to those groups.
  const cte = payloadFreeRootsCte(
    `timestamp >= TIMESTAMP '${start}' AND timestamp <= TIMESTAMP '${end}'`,
  );

  const totalRows = await db.query<{ n: number | bigint }>(
    `${cte} SELECT count(*) AS n FROM root_spans ${statusWhere}`,
  );
  const total = Number(totalRows[0]?.n ?? 0);

  const rows = await db.query<Record<string, unknown>>(
    `${cte}
     SELECT * FROM root_spans ${statusWhere}
     ORDER BY startedAt ${direction}
     LIMIT ${perPage} OFFSET ${page * perPage}`,
  );

  // Phase 2: previews, one group at a time. Sequential on purpose — the point
  // is that at most ONE trace's payload values are materialized at once.
  const spans: LiveTraceSpan[] = [];
  for (const row of rows) {
    spans.push(await withPreviews(db, row));
  }

  return {
    spans,
    pagination: { total, page, perPage, hasMore: (page + 1) * perPage < total },
  };
}

/**
 * The payload-free root reconstruction both read paths share.
 *
 * Every column here is a scalar or a validity check. NOTHING from the JSON
 * payload family (`input`, `output`, `error`, `attributes`, `metadata`, `tags`,
 * `scope`, `links`, `requestContext`) is aggregated: `error` surfaces only as
 * `bool_or(error IS NOT NULL)`, which reads validity masks and never values.
 * That is the whole property — memory is bounded by row metadata regardless of
 * how large the payloads on those rows happen to be.
 *
 * Shared rather than copied because the stock `listTraces` is the easy thing to
 * reach for and it aggregates all nine payload columns with `arg_max`. That is
 * what OOM'd the audit page (2026-08-18) and, separately, the
 * retention sweeper (2026-08-23). One implementation means the
 * next caller inherits the fix instead of rediscovering the bug.
 *
 * `candidateTimeWhere` bounds the START event, which is also the prefilter that
 * keeps the scan off the rest of the table.
 */
function payloadFreeRootsCte(candidateTimeWhere: string): string {
  return `
    WITH candidate_roots AS (
      SELECT traceId, spanId
      FROM span_events
      WHERE eventType = 'start' AND parentSpanId IS NULL
        AND ${candidateTimeWhere}
    ),
    root_spans AS (
      SELECT
        traceId,
        spanId,
        arg_max(name, timestamp) FILTER (WHERE name IS NOT NULL) AS name,
        arg_max(spanType, timestamp) FILTER (WHERE spanType IS NOT NULL) AS spanType,
        arg_max(isEvent, timestamp) FILTER (WHERE isEvent IS NOT NULL) AS isEvent,
        coalesce(min(timestamp) FILTER (WHERE eventType = 'start'), min(timestamp)) AS startedAt,
        arg_max(endedAt, timestamp) FILTER (WHERE endedAt IS NOT NULL) AS endedAt,
        arg_max(entityType, timestamp) FILTER (WHERE entityType IS NOT NULL) AS entityType,
        arg_max(entityId, timestamp) FILTER (WHERE entityId IS NOT NULL) AS entityId,
        arg_max(entityName, timestamp) FILTER (WHERE entityName IS NOT NULL) AS entityName,
        arg_max(userId, timestamp) FILTER (WHERE userId IS NOT NULL) AS userId,
        arg_max(resourceId, timestamp) FILTER (WHERE resourceId IS NOT NULL) AS resourceId,
        arg_max(sessionId, timestamp) FILTER (WHERE sessionId IS NOT NULL) AS sessionId,
        arg_max(threadId, timestamp) FILTER (WHERE threadId IS NOT NULL) AS threadId,
        bool_or(error IS NOT NULL) AS hasError
      FROM span_events
      WHERE (traceId, spanId) IN (SELECT traceId, spanId FROM candidate_roots)
      GROUP BY traceId, spanId
    )
  `;
}

/** Runs of one entity over a window, by reconstructed status. */
export type TraceVolumeGroup = {
  slug: string | null;
  name: string;
  completed: number;
  errors: number;
  running: number;
  total: number;
};

/**
 * Root-span counts per entity over a window, counted in SQL from the
 * payload-free reconstruction. This is what the Audit Overview charts.
 *
 * The Overview used to fetch a 100-root page from the stock `listTraces` every
 * minute and count it in the control plane. That page carries every payload
 * column in full, just to read an entity name and a status per row. On
 * one agent computer that request was what failed at the DuckDB budget right
 * before the container was OOM-killed (2026-10-13). Counting here reads no
 * payload at all. It is also exact, where the page silently capped every range
 * at 100 runs.
 *
 * Group by the stable entity ID (our agent slug), never its display name.
 * The latest display name is decoration, so renames keep one row and agents
 * with the same name keep separate counts. Missing IDs stay unattributed.
 */
export async function traceVolume(
  db: DuckDBConnection,
  input: { start: string; end: string; entityType?: string },
): Promise<{ total: number; groups: TraceVolumeGroup[] }> {
  const start = toSqlTimestamp(input.start);
  const end = toSqlTimestamp(input.end);
  const rows = await db.query<Record<string, unknown>>(
    `${payloadFreeRootsCte(`timestamp >= TIMESTAMP '${start}' AND timestamp <= TIMESTAMP '${end}'`)}
     SELECT
       entityId AS slug,
       CASE WHEN entityId IS NULL THEN 'Unknown'
         ELSE coalesce(arg_max(entityName, startedAt), entityId) END AS name,
       count(*) FILTER (WHERE hasError) AS errors,
       count(*) FILTER (WHERE NOT hasError AND endedAt IS NULL) AS running,
       count(*) FILTER (WHERE NOT hasError AND endedAt IS NOT NULL) AS completed,
       count(*) AS total
     FROM root_spans
     WHERE entityType = ?
     GROUP BY entityId
     ORDER BY total DESC, name ASC`,
    [input.entityType ?? "agent"],
  );
  const groups = rows.map((row) => ({
    slug: row.slug == null ? null : String(row.slug),
    name: String(row.name),
    completed: Number(row.completed ?? 0),
    errors: Number(row.errors ?? 0),
    running: Number(row.running ?? 0),
    total: Number(row.total ?? 0),
  }));
  return { total: groups.reduce((sum, group) => sum + group.total, 0), groups };
}

/** A still-running root span, carrying only what the sweeper needs to close it. */
export type StaleRootSpan = {
  traceId: string;
  spanId: string;
  name: string | null;
  spanType: string | null;
  isEvent: boolean | null;
  startedAt: Date;
};

/**
 * Root spans that started at or before `cutoff` and are still RUNNING.
 *
 * The retention sweeper's cohort. It used to come from the stock `listTraces`
 * with a RUNNING filter, which dragged every payload column through `arg_max`
 * for no reason at all — the sweeper reads none of them, it only needs enough
 * identity to append a synthetic `end` event. On a 2.1 GB store that query
 * could not complete inside the 512 MiB serving budget, so the sweeper failed
 * every tick, retention never ran, and the store grew without bound
 * (2026-08-23).
 *
 * Deliberately unbounded below: residue from past deployments must be swept
 * even when it is days old.
 */
export async function listStaleRunningRoots(
  db: DuckDBConnection,
  input: { cutoff: Date; limit: number },
): Promise<StaleRootSpan[]> {
  const cutoff = toSqlTimestamp(input.cutoff.toISOString());
  const limit = Math.max(1, Math.trunc(input.limit));
  const rows = await db.query<Record<string, unknown>>(
    `${payloadFreeRootsCte(`timestamp <= TIMESTAMP '${cutoff}'`)}
     SELECT traceId, spanId, name, spanType, isEvent, startedAt
     FROM root_spans
     WHERE NOT hasError AND endedAt IS NULL AND startedAt <= TIMESTAMP '${cutoff}'
     ORDER BY startedAt ASC
     LIMIT ${limit}`,
  );
  return rows.flatMap((row) => {
    const startedAt = toIso(row.startedAt);
    // A root with no resolvable start timestamp cannot be aged against the
    // cutoff; skip rather than invent one.
    if (startedAt == null) return [];
    return [
      {
        traceId: String(row.traceId ?? ""),
        spanId: String(row.spanId ?? ""),
        name: stringOrNull(row.name),
        spanType: stringOrNull(row.spanType),
        isEvent: typeof row.isEvent === "boolean" ? row.isEvent : null,
        startedAt: new Date(startedAt),
      },
    ];
  });
}

async function withPreviews(
  db: DuckDBConnection,
  row: Record<string, unknown>,
): Promise<LiveTraceSpan> {
  const traceId = String(row.traceId ?? "");
  const spanId = String(row.spanId ?? "");
  const previews = await db.query<{ input: string | null; error: string | null }>(
    `SELECT
       arg_max(substr(CAST(input AS VARCHAR), 1, ${LIVE_LIST_INPUT_CAP}), timestamp)
         FILTER (WHERE input IS NOT NULL) AS input,
       arg_max(substr(CAST(error AS VARCHAR), 1, ${LIVE_LIST_ERROR_CAP}), timestamp)
         FILTER (WHERE error IS NOT NULL) AS error
     FROM span_events
     WHERE traceId = ? AND spanId = ?`,
    [traceId, spanId],
  );
  const endedAt = toIso(row.endedAt);
  const hasError = row.hasError === true;
  return {
    traceId,
    spanId,
    parentSpanId: null,
    name: stringOrNull(row.name),
    spanType: stringOrNull(row.spanType),
    startedAt: toIso(row.startedAt),
    endedAt,
    // Mirrors @mastra/core's computeTraceStatus over the reconstructed row.
    status: hasError ? "error" : endedAt == null ? "running" : "success",
    entityType: stringOrNull(row.entityType),
    entityId: stringOrNull(row.entityId),
    entityName: stringOrNull(row.entityName),
    userId: stringOrNull(row.userId),
    resourceId: stringOrNull(row.resourceId),
    sessionId: stringOrNull(row.sessionId),
    threadId: stringOrNull(row.threadId),
    input: parseMaybeJson(previews[0]?.input),
    error: parseMaybeJson(previews[0]?.error),
  };
}

/** Truncation can cut a JSON payload mid-token; the raw prefix still previews. */
function parseMaybeJson(value: unknown): unknown {
  if (value == null) return undefined;
  const text = String(value);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function toIso(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  const d = new Date(String(value).replace(" ", "T") + (String(value).endsWith("Z") ? "" : "Z"));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** ISO → DuckDB timestamp literal, validated through Date so nothing raw is inlined. */
function toSqlTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new Error(`invalid timestamp: ${iso}`);
  return d.toISOString().replace("T", " ").replace(/\.\d+Z$/, "");
}
