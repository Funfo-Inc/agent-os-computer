import "server-only";

import { tenantRuntimeFetch } from "@/lib/runtime/client";

import { resolvePartitionUrls } from "./archive-query";
import type { AgentRunExportRow } from "./run-export-csv";
import { scopeTraceSpans } from "./trace-access";
import {
  loadSessionLookup,
  traceTextPreview,
  traceUserContext,
  type TraceSpan,
  type UserTraceContext,
} from "./trace-normalize";

/**
 * Per-agent run export (docs/plans/observability-history.md § export).
 *
 * A requested date range does not respect the retention boundary — asking for
 * "March through today" spans archived Parquet days AND hot-store days, and
 * where the boundary sits moves daily as the sweep runs. So both lanes are
 * always asked for the whole range and the answers are merged by traceId
 * rather than the range being split at a cutoff we would have to compute and
 * keep in sync with the sweeper. A day caught mid-sweep (exported but not yet
 * deleted, or vice versa) therefore shows up exactly once.
 */

/** Mirror of the runtime's ceiling, enforced here so the error is friendly. */
export const MAX_EXPORT_ROWS = 20_000;

export type AgentRunExportInput = {
  tenantId: string;
  /** Mastra entity id — our agent slug. */
  agentId: string;
  /** Display name; matched as a fallback for spans recorded without an id. */
  agentName?: string | null;
  startDay: string;
  endDay: string;
  status?: "success" | "error" | "running" | null;
  currentUserId: string;
  currentUserEmail: string | null;
  limit?: number;
};

export type AgentRunExportResult = {
  rows: AgentRunExportRow[];
  /** True when the row ceiling cut the export short. */
  truncated: boolean;
};

/** The runtime's export row, as it comes over the wire. */
type RuntimeExportRow = TraceSpan & {
  status: "success" | "error" | "running";
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCost: number | null;
  costUnit: string | null;
};

type RuntimeExportResponse = {
  ok?: boolean;
  error?: string;
  rows?: RuntimeExportRow[];
  truncated?: boolean;
};

/** A runtime too old to hold the export endpoint answers 404 rather than 400. */
export class RuntimeExportUnavailableError extends Error {
  constructor() {
    super(
      "this agent computer has not picked up the export update yet — try again after its next update",
    );
  }
}

export async function exportAgentRuns(
  input: AgentRunExportInput,
): Promise<AgentRunExportResult> {
  const limit = Math.min(MAX_EXPORT_ROWS, Math.max(1, input.limit ?? MAX_EXPORT_ROWS));
  const start = `${input.startDay}T00:00:00.000Z`;
  const end = `${input.endDay}T23:59:59.999Z`;
  const shared = {
    entityId: input.agentId,
    entityName: input.agentName ?? null,
    start,
    end,
    ...(input.status ? { status: input.status } : {}),
    limit,
  };

  // Archive first: it is the lane that can refuse (too many partitions), and
  // failing before waking the runtime for the hot half is the cheaper order.
  const [spanUrls, metricUrls] = await Promise.all([
    resolvePartitionUrls(input.tenantId, input.startDay, input.endDay, "spans"),
    resolvePartitionUrls(input.tenantId, input.startDay, input.endDay, "metrics"),
  ]);

  const archived =
    spanUrls.length > 0
      ? await callRuntimeExport(input.tenantId, {
          ...shared,
          source: "archive",
          spanUrls,
          metricUrls,
        })
      : { rows: [], truncated: false };

  const hot = await callRuntimeExport(input.tenantId, { ...shared, source: "hot" });

  // Hot wins a tie: a day mid-sweep can have rows in both, and the hot store
  // holds the newer events (the archive copy is what was there at export time).
  const byTrace = new Map<string, RuntimeExportRow>();
  for (const row of archived.rows ?? []) byTrace.set(String(row.traceId), row);
  for (const row of hot.rows ?? []) byTrace.set(String(row.traceId), row);

  const merged = [...byTrace.values()].sort(
    (a, b) => Date.parse(a.startedAt ?? "") - Date.parse(b.startedAt ?? ""),
  );
  const truncated =
    Boolean(archived.truncated) || Boolean(hot.truncated) || merged.length > limit;
  const capped = await scopeTraceSpans(merged.slice(0, limit), {
    tenantId: input.tenantId, userId: input.currentUserId,
  });

  const sessionLookup = await loadSessionLookup({
    tenantId: input.tenantId,
    currentUserId: input.currentUserId,
    currentUserEmail: input.currentUserEmail,
    spans: capped,
  });

  return {
    rows: capped.map((row) => toExportRow(row, sessionLookup, input.agentName ?? input.agentId)),
    truncated,
  };
}

async function callRuntimeExport(
  tenantId: string,
  payload: Record<string, unknown>,
): Promise<RuntimeExportResponse> {
  const { response } = await tenantRuntimeFetch(
    tenantId,
    "/admin/observability/export",
    { method: "POST", body: JSON.stringify(payload) },
  );
  if (response.status === 404) throw new RuntimeExportUnavailableError();
  const body = (await response.json().catch(() => ({}))) as RuntimeExportResponse;
  if (!response.ok || !body.ok) {
    throw new Error(`export query failed (${response.status}): ${body.error ?? "unknown"}`);
  }
  return body;
}

/** Preview budgets: long enough to be useful in a cell, short enough to scan. */
const INPUT_PREVIEW_CHARS = 300;
const OUTPUT_PREVIEW_CHARS = 300;
const ERROR_PREVIEW_CHARS = 300;

function toExportRow(
  row: RuntimeExportRow,
  sessionLookup: Map<string, UserTraceContext>,
  fallbackAgent: string,
): AgentRunExportRow {
  const user = traceUserContext(row, sessionLookup);
  const startedAt = row.startedAt ?? null;
  const endedAt = row.endedAt ?? null;
  return {
    startedAt,
    endedAt,
    durationMs: durationBetween(startedAt, endedAt),
    agent: row.entityName ?? row.entityId ?? fallbackAgent,
    status: row.status,
    user: user.userLabel,
    sessionId: user.sessionId,
    traceId: row.traceId ?? "",
    runName: row.name ?? "",
    inputPreview: traceTextPreview(row.input, INPUT_PREVIEW_CHARS),
    outputPreview: traceTextPreview(row.output, OUTPUT_PREVIEW_CHARS),
    errorPreview: errorText(row.error),
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    estimatedCost: row.estimatedCost,
    costUnit: row.costUnit,
  };
}

function durationBetween(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  const ms = Date.parse(end) - Date.parse(start);
  return Number.isFinite(ms) ? Math.max(0, ms) : null;
}

/** Errors are rarely prose — prefer `message`, fall back to compact JSON. */
function errorText(error: unknown): string {
  if (error === null || error === undefined) return "";
  if (typeof error === "string") return truncate(error, ERROR_PREVIEW_CHARS);
  if (typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) {
      return truncate(message.trim(), ERROR_PREVIEW_CHARS);
    }
  }
  try {
    return truncate(JSON.stringify(error), ERROR_PREVIEW_CHARS);
  } catch {
    return truncate(String(error), ERROR_PREVIEW_CHARS);
  }
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}
