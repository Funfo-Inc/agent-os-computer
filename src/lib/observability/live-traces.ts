import "server-only";

import type { TraceSpan } from "@/lib/observability/trace-normalize";
import {
  RuntimeAsleepError,
  RuntimeHttpError,
  isRuntimeAsleepResponse,
  tenantRuntimeFetch,
} from "@/lib/runtime/client";

/**
 * Reads against the runtime's hot observability store, shared by the Live
 * Traces lane and the date-range (Archive) lane for the days not archived yet.
 */

type TracesResponse = {
  pagination?: {
    total?: number;
    page?: number;
    perPage?: number | false;
    hasMore?: boolean;
  };
  spans?: TraceSpan[];
};

type TraceResponse = {
  traceId?: string;
  spans?: TraceSpan[];
  trace?: { spans?: TraceSpan[] };
};

export type LiveTraceList = {
  spans: TraceSpan[];
  total: number;
  page: number;
  perPage: number;
  hasMore: boolean;
};

/** Root traces started inside [start, end], newest first, one page. */
export async function liveTraceList(input: {
  tenantId: string;
  start: string;
  end: string;
  status?: "success" | "error" | "running" | null;
  page: number;
  perPage: number;
  /** Cold-start a sleeping runtime (an explicit date-range request) instead of failing asleep. */
  wake?: boolean;
}): Promise<LiveTraceList> {
  const params = new URLSearchParams({
    startedAt: JSON.stringify({ start: input.start, end: input.end }),
    page: String(input.page),
    perPage: String(input.perPage),
    field: "startedAt",
    direction: "DESC",
  });
  // Server-side status filter (`status=success|error|running`) so pagination
  // stays correct — the Overview's error counts deep-link here with
  // `status=error`.
  if (input.status) params.set("status", input.status);

  // The runtime's own list endpoint, NOT Mastra's `/api/observability/traces`:
  // the stock reconstruction aggregates full payloads per span, and a page of
  // megabyte-scale inputs blows the agent computer's DuckDB memory budget
  // (one agent computer, 2026-08-18). The ops route truncates payloads before
  // aggregating — same rows, list-preview fidelity, bounded memory.
  // An agent computer older than 0.47.0 has no such route (404) — fall back
  // to the stock endpoint until the fleet rollout reaches it.
  const wake = input.wake ?? false;
  const res = await runtimeFetch(input.tenantId, `/admin/ops/traces-list?${params.toString()}`, wake).catch(
    (error: unknown) => {
      if (error instanceof RuntimeHttpError && error.status === 404) {
        return runtimeFetch(input.tenantId, `/api/observability/traces?${params.toString()}`, wake);
      }
      throw error;
    },
  );
  const body = (await res.json()) as TracesResponse;
  const spans = Array.isArray(body.spans) ? body.spans : [];
  const perPage = body.pagination?.perPage;
  return {
    spans,
    total: body.pagination?.total ?? spans.length,
    page: body.pagination?.page ?? input.page,
    perPage: typeof perPage === "number" ? perPage : input.perPage,
    hasMore: body.pagination?.hasMore ?? false,
  };
}

/**
 * One trace with its full payloads, from Mastra's stock trace endpoint: it
 * prunes to a single trace's spans, which keeps it inside the DuckDB budget.
 * Throws `RuntimeHttpError` (404 when the hot store doesn't hold the trace).
 *
 * There used to be a fallback to the stock trace LIST (`?traceId=…`) on any
 * failure. That list only returns root spans, so it couldn't show the trace
 * anyway. When the first call had failed for memory, the fallback was a second,
 * heavier query against the same budget (one agent computer, 2026-10-13).
 */
export async function liveTraceDetail(
  tenantId: string,
  traceId: string,
  options?: { wake?: boolean },
): Promise<TraceSpan[]> {
  const res = await runtimeFetch(
    tenantId,
    `/api/observability/traces/${encodeURIComponent(traceId)}`,
    options?.wake ?? false,
  );
  const body = (await res.json()) as TraceResponse | TraceSpan[];
  return spansFromBody(body).filter((span) => !span.traceId || span.traceId === traceId);
}

async function runtimeFetch(tenantId: string, path: string, wake: boolean): Promise<Response> {
  const { response: res } = await tenantRuntimeFetch(tenantId, path, {
    headers: { Accept: "application/json" },
    // GETs are passive (never cold-start the box) unless the caller asks.
    ...(wake ? { passive: false } : {}),
  });
  if (!res.ok) {
    if (isRuntimeAsleepResponse(res)) throw new RuntimeAsleepError();
    const text = await res.text().catch(() => "");
    throw new RuntimeHttpError(res.status, text, `runtime returned ${res.status}: ${text.slice(0, 300)}`);
  }
  return res;
}

function spansFromBody(body: TraceResponse | TraceSpan[]): TraceSpan[] {
  if (Array.isArray(body)) return body;
  if (Array.isArray(body.spans)) return body.spans;
  if (Array.isArray(body.trace?.spans)) return body.trace.spans;
  return [];
}
