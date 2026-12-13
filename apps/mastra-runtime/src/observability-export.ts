/**
 * Per-agent run export: one row per agent run over a date range, read from
 * either the hot store (`span_events`) or archived Parquet partitions with
 * the SAME SQL. The control plane stitches the two halves together and
 * serializes CSV — see src/lib/observability/run-export.ts.
 *
 * Why a dedicated query instead of paging the trace list: the list lane
 * reconstructs EVERY span in the window and filters afterwards, so pulling
 * one agent's year out of it would re-download and re-aggregate every
 * partition once per page. Here the agent filter is a pre-filter — the
 * `roots` CTE picks the matching root spans first and the reconstruction
 * only ever aggregates those groups, which is both the correctness win
 * (one round trip, no paging skew) and the memory win (aggregate state is
 * bounded by one agent's runs, not the store).
 *
 * Same 512 MiB DuckDB budget as everything else on this connection, hence
 * the payload cap below and the hard row ceiling.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DuckDBConnection } from "@mastra/duckdb";

/**
 * Payload budget per column, applied BEFORE aggregation (the arg_max state
 * holds one candidate per group, so uncapped payloads decide the query's
 * peak memory). Generous enough that the control plane can still dig the
 * prompt text out of a message array — the same reason the archive list
 * lane caps at 4 000 — but small enough that 20 000 rows stay in budget.
 */
const PREVIEW_CHARS = 1200;

/** Ceiling on rows per export. The control plane mirrors it. */
export const MAX_EXPORT_ROWS = 20_000;

/** Cap on partitions per export, mirroring the archive query lane. */
const MAX_PARTITIONS_PER_EXPORT = 62;

/** Token metrics Mastra records per model call — same names the usage page reads. */
const TOKEN_INPUT_METRIC = "mastra_model_total_input_tokens";
const TOKEN_OUTPUT_METRIC = "mastra_model_total_output_tokens";

export type ExportRunsInput = {
  /** "hot" reads the live event tables; "archive" reads the presigned partitions. */
  source: "hot" | "archive";
  /** archive only: presigned GETs for the `spans` partitions in range. */
  spanUrls?: string[];
  /** archive only: presigned GETs for the `metrics` partitions in range (may be empty). */
  metricUrls?: string[];
  /** The agent, by Mastra entity id (our agent slug). */
  entityId: string;
  /** Display name, matched as a fallback for spans recorded without an entityId. */
  entityName?: string | null;
  /** ISO instants, applied to the reconstructed startedAt. */
  start: string;
  end: string;
  status?: "success" | "error" | "running";
  limit?: number;
};

export type ExportRunRow = {
  traceId: string;
  spanId: string;
  name: string | null;
  spanType: string | null;
  startedAt: string | null;
  endedAt: string | null;
  status: "success" | "error" | "running";
  entityId: string | null;
  entityName: string | null;
  sessionId: string | null;
  threadId: string | null;
  userId: string | null;
  resourceId: string | null;
  input?: unknown;
  output?: unknown;
  error?: unknown;
  metadata?: unknown;
  requestContext?: unknown;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCost: number | null;
  costUnit: string | null;
};

export type ExportRunsResult = {
  rows: ExportRunRow[];
  /** True when the row ceiling cut the result short — the range needs narrowing. */
  truncated: boolean;
};

/**
 * Run the export. In archive mode the presigned partitions are downloaded to
 * a temp dir first (day partitions are single-digit MB, same as the archive
 * query lane) and removed on the way out.
 */
export async function exportAgentRuns(
  db: DuckDBConnection,
  input: ExportRunsInput,
): Promise<ExportRunsResult> {
  const limit = Math.min(MAX_EXPORT_ROWS, Math.max(1, input.limit ?? MAX_EXPORT_ROWS));
  if (!input.entityId) throw new Error("entityId required");

  if (input.source === "hot") {
    return runExport(db, input, limit, "span_events", "metric_events");
  }

  const spanUrls = input.spanUrls ?? [];
  const metricUrls = input.metricUrls ?? [];
  if (spanUrls.length === 0) return { rows: [], truncated: false };
  if (spanUrls.length + metricUrls.length > MAX_PARTITIONS_PER_EXPORT * 2) {
    throw new Error(`too many partitions (${spanUrls.length + metricUrls.length})`);
  }

  const dir = await mkdtemp(join(tmpdir(), "obs-export-"));
  try {
    const spanFiles = await downloadAll(spanUrls, dir, "s");
    const metricFiles = await downloadAll(metricUrls, dir, "m");
    return await runExport(
      db,
      input,
      limit,
      parquetSource(spanFiles),
      metricFiles.length > 0 ? parquetSource(metricFiles) : null,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function downloadAll(urls: string[], dir: string, prefix: string): Promise<string[]> {
  const files: string[] = [];
  for (const [i, url] of urls.entries()) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`partition fetch failed: ${res.status}`);
    const file = join(dir, `${prefix}${i}.parquet`);
    await writeFile(file, Buffer.from(await res.arrayBuffer()));
    files.push(file);
  }
  return files;
}

function parquetSource(files: string[]): string {
  const list = files.map((f) => `'${f.replaceAll("'", "''")}'`).join(", ");
  return `read_parquet([${list}], union_by_name = true)`;
}

async function runExport(
  db: DuckDBConnection,
  input: ExportRunsInput,
  limit: number,
  spans: string,
  metrics: string | null,
): Promise<ExportRunsResult> {
  const bounds = [
    `startedAt >= TIMESTAMP '${toSqlTimestamp(input.start)}'`,
    `startedAt <= TIMESTAMP '${toSqlTimestamp(input.end)}'`,
  ];
  // Same tri-state the live and archive list lanes use. A JSON `null` payload
  // casts to the string 'null', which is not an error.
  const hasError = `(error IS NOT NULL AND error != 'null')`;
  if (input.status === "error") bounds.push(hasError);
  else if (input.status === "success") bounds.push(`NOT ${hasError} AND endedAt IS NOT NULL`);
  else if (input.status === "running") bounds.push(`NOT ${hasError} AND endedAt IS NULL`);

  // Qualified with the `events` alias, aliased back to the bare column name —
  // `AS s.input` would not be a legal identifier.
  const p = (col: string) => `substr(CAST(s.${col} AS VARCHAR), 1, ${PREVIEW_CHARS}) AS ${col}`;
  const latest = (col: string) =>
    `arg_max(${col}, timestamp) FILTER (WHERE ${col} IS NOT NULL) AS ${col}`;

  const tokens = metrics
    ? `LEFT JOIN (
        SELECT traceId,
          sum(value) FILTER (WHERE name = '${TOKEN_INPUT_METRIC}') AS inputTokens,
          sum(value) FILTER (WHERE name = '${TOKEN_OUTPUT_METRIC}') AS outputTokens,
          sum(estimatedCost) AS estimatedCost,
          arg_max(costUnit, timestamp) FILTER (WHERE costUnit IS NOT NULL) AS costUnit
        FROM ${metrics}
        WHERE traceId IN (SELECT traceId FROM runs)
        GROUP BY traceId
      ) t ON t.traceId = r.traceId`
    : "";
  const tokenCols = metrics
    ? "t.inputTokens, t.outputTokens, t.estimatedCost, t.costUnit"
    : "NULL AS inputTokens, NULL AS outputTokens, NULL AS estimatedCost, NULL AS costUnit";

  const sql = `
    WITH roots AS (
      SELECT DISTINCT traceId, spanId
      FROM ${spans}
      WHERE parentSpanId IS NULL AND (entityId = ? OR entityName = ?)
    ),
    events AS (
      SELECT s.eventType, s.timestamp, s.traceId, s.spanId, s.name, s.spanType, s.endedAt,
             s.entityId, s.entityName, s.sessionId, s.threadId, s.userId, s.resourceId,
             ${p("input")}, ${p("output")}, ${p("error")},
             ${p("metadata")}, ${p("requestContext")}
      FROM ${spans} s
      JOIN roots r ON s.traceId = r.traceId AND s.spanId = r.spanId
    ),
    recon AS (
      SELECT traceId, spanId,
        ${latest("name")},
        ${latest("spanType")},
        coalesce(min(timestamp) FILTER (WHERE eventType = 'start'), min(timestamp)) AS startedAt,
        ${latest("endedAt")},
        ${latest("entityId")},
        ${latest("entityName")},
        ${latest("sessionId")},
        ${latest("threadId")},
        ${latest("userId")},
        ${latest("resourceId")},
        ${latest("input")},
        ${latest("output")},
        ${latest("error")},
        ${latest("metadata")},
        ${latest("requestContext")}
      FROM events
      GROUP BY traceId, spanId
    ),
    runs AS (
      SELECT * FROM recon
      WHERE ${bounds.join(" AND ")}
      ORDER BY startedAt ASC
      LIMIT ${limit}
    )
    SELECT r.*, ${tokenCols}
    FROM runs r
    ${tokens}
    ORDER BY r.startedAt ASC
  `;

  const rows = await db.query<Record<string, unknown>>(sql, [
    input.entityId,
    input.entityName ?? input.entityId,
  ]);
  return { rows: rows.map(toExportRow), truncated: rows.length >= limit };
}

function toExportRow(row: Record<string, unknown>): ExportRunRow {
  const endedAt = row.endedAt ? toIso(row.endedAt) : null;
  const errored = row.error != null && String(row.error) !== "null";
  return {
    traceId: String(row.traceId),
    spanId: String(row.spanId),
    name: strOrNull(row.name),
    spanType: strOrNull(row.spanType),
    startedAt: row.startedAt ? toIso(row.startedAt) : null,
    endedAt,
    status: errored ? "error" : endedAt ? "success" : "running",
    entityId: strOrNull(row.entityId),
    entityName: strOrNull(row.entityName),
    sessionId: strOrNull(row.sessionId),
    threadId: strOrNull(row.threadId),
    userId: strOrNull(row.userId),
    resourceId: strOrNull(row.resourceId),
    input: parseMaybeJson(row.input),
    output: parseMaybeJson(row.output),
    ...(errored ? { error: parseMaybeJson(row.error) } : {}),
    metadata: parseMaybeJson(row.metadata),
    requestContext: parseMaybeJson(row.requestContext),
    inputTokens: numOrNull(row.inputTokens),
    outputTokens: numOrNull(row.outputTokens),
    estimatedCost: numOrNull(row.estimatedCost),
    costUnit: strOrNull(row.costUnit),
  };
}

function strOrNull(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function toIso(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  const raw = String(v);
  const d = new Date(raw.replace(" ", "T") + (raw.endsWith("Z") ? "" : "Z"));
  return Number.isNaN(d.getTime()) ? raw : d.toISOString();
}

function parseMaybeJson(v: unknown): unknown {
  if (typeof v !== "string") return v;
  try {
    return JSON.parse(v);
  } catch {
    // Truncated at PREVIEW_CHARS mid-JSON — hand the raw text over, the
    // control plane's preview extractor reads strings fine.
    return v;
  }
}

/** ISO-ish input → DuckDB timestamp literal (UTC, second precision). */
function toSqlTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new Error(`invalid timestamp: ${iso}`);
  return d.toISOString().replace("T", " ").replace(/\.\d+Z$/, "");
}
