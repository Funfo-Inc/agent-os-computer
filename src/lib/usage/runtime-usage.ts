import "server-only";

import { RuntimeHttpError, tenantRuntimeFetch } from "@/lib/runtime/client";

import {
  TOKEN_INPUT_METRIC,
  TOKEN_OUTPUT_METRIC,
  loadTokenUsageByAgent,
  numberOrZero,
  stringOrNull,
  type RuntimeAgentTokenUsage,
} from "./agent-token-usage";
import type { TraceGroup } from "./daily-usage";
export { loadTokenUsageByAgent, numberOrZero, stringOrNull } from "./agent-token-usage";
export type { RuntimeAgentTokenUsage } from "./agent-token-usage";

/**
 * Runtime-lane token usage, read from the per-tenant runtime's Mastra
 * Observability metrics (`mastra_model_total_input/output_tokens`, stored in the
 * runtime container's DuckDB). Shared by the inbox observability dashboard and
 * the Audit → Overview page.
 *
 * These metrics live INSIDE the runtime and are only queryable while it's awake.
 * A passive read deliberately does NOT wake a scaled-to-zero box — it comes back
 * as the synthetic "asleep" 503, which we surface as `{ asleep: true }` so the
 * caller can show "metrics resume once it's awake" instead of an error.
 */

export type DateWindow = { start: string; end: string };

export type RuntimeTokenUsage = {
  asleep: boolean;
  totalTokens: number;
  estimatedCost: number | null;
  costUnit: string | null;
  agents: RuntimeAgentTokenUsage[];
};

type MetricAggregateResponse = {
  value?: number | null;
  previousValue?: number | null;
  changePercent?: number | null;
  estimatedCost?: number | null;
  previousEstimatedCost?: number | null;
  costChangePercent?: number | null;
  costUnit?: string | null;
};

export type RuntimeFetch = (path: string, init?: RequestInit) => Promise<Response>;

/** A runtime fetch that throws an `{ asleep: true }`-marked error on the sleep 503. */
export function makeRuntimeClient(tenantId: string): RuntimeFetch {
  return async function runtimeFetch(path: string, init?: RequestInit): Promise<Response> {
    const headers = new Headers(init?.headers);
    if (!headers.has("Accept")) headers.set("Accept", "application/json");
    // The metrics endpoints are POSTs, which `tenantRuntimeFetch` treats as
    // active by default — without the override every dashboard read would
    // cold-start a sleeping runtime and refresh its idle clock, defeating
    // scale-to-zero. These are pure reads: force passive so a sleeping box
    // answers with the synthetic asleep 503 instead of waking.
    const { response: res } = await tenantRuntimeFetch(tenantId, path, {
      ...init,
      headers,
      passive: true,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      const err = new RuntimeHttpError(
        res.status,
        text,
        `runtime returned ${res.status}: ${text.slice(0, 300)}`,
      ) as RuntimeHttpError & { asleep?: boolean };
      if (res.status === 503 && text.includes("asleep")) err.asleep = true;
      throw err;
    }
    return res;
  };
}

export function isAsleep(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { asleep?: boolean }).asleep);
}

export async function loadTokenAggregate(
  runtimeFetch: RuntimeFetch,
  window: DateWindow,
): Promise<MetricAggregateResponse> {
  const res = await runtimeFetch("/api/observability/metrics/aggregate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: [TOKEN_INPUT_METRIC, TOKEN_OUTPUT_METRIC],
      aggregation: "sum",
      filters: { timestamp: { start: window.start, end: window.end } },
      comparePeriod: "previous_period",
    }),
  });
  return (await res.json()) as MetricAggregateResponse;
}

/**
 * One-shot: total + per-agent runtime token usage for a window. Returns
 * `{ asleep: true, … }` (zeros) when the runtime is scaled to zero rather than
 * throwing, so the page can render the rest of the view calmly.
 */
export async function getRuntimeTokenUsage(
  tenantId: string,
  window: DateWindow,
): Promise<RuntimeTokenUsage> {
  const runtimeFetch = makeRuntimeClient(tenantId);
  try {
    const [aggregate, agents] = await Promise.all([
      loadTokenAggregate(runtimeFetch, window),
      loadTokenUsageByAgent(runtimeFetch, window),
    ]);
    return {
      asleep: false,
      totalTokens: numberOrZero(aggregate.value),
      estimatedCost: aggregate.estimatedCost ?? null,
      costUnit: aggregate.costUnit ?? null,
      agents,
    };
  } catch (error) {
    if (isAsleep(error)) {
      return { asleep: true, totalTokens: 0, estimatedCost: null, costUnit: null, agents: [] };
    }
    throw error;
  }
}

type TraceEntityType = "agent" | "workflow_run" | "tool";

type TraceSpan = {
  entityType?: string | null;
  entityName?: string | null;
  entityId?: string | null;
  rootEntityName?: string | null;
  rootEntityId?: string | null;
  status?: string;
};

export type TraceVolume = { total: number; groups: TraceGroup[]; byAgentAvailable: boolean };

/**
 * Runs per agent in the window, counted by the runtime in SQL without reading
 * any payload (`/admin/ops/trace-volume`, runtime 0.145.0).
 *
 * This used to page 100 roots out of Mastra's stock `/api/observability/traces`
 * and count them here. That page carries every payload column in full, every
 * minute, only to read a name and a status per row. On one busy agent computer it
 * was the request failing at the DuckDB budget right before the container was
 * OOM-killed (2026-10-13). It also capped every range at 100 runs.
 *
 * An agent computer that predates the route (404) is counted from the
 * payload-free traces list instead (still capped at 100 runs), never from the
 * stock endpoint.
 */
export async function loadTraceVolume(
  runtimeFetch: RuntimeFetch,
  window: DateWindow,
  entityType: TraceEntityType,
): Promise<TraceVolume> {
  const startedAt = JSON.stringify({ start: window.start, end: window.end });
  try {
    const res = await runtimeFetch(
      `/admin/ops/trace-volume?${new URLSearchParams({ startedAt, entityType }).toString()}`,
    );
    const body = (await res.json()) as { groups?: TraceGroup[] };
    const groups = Array.isArray(body.groups) ? body.groups : [];
    // Images before 0.150.0 return name aggregates. Keep their grand total,
    // but don't attach those counts to any individual agent.
    const byAgentAvailable = groups.every((g) => g.slug !== undefined);
    return {
      total: groups.reduce((sum, g) => sum + g.total, 0),
      groups: byAgentAvailable ? groups : [],
      byAgentAvailable,
    };
  } catch (error) {
    if (!(error instanceof RuntimeHttpError && error.status === 404)) throw error;
  }
  const params = new URLSearchParams({ startedAt, page: "0", perPage: "100", direction: "DESC" });
  const res = await runtimeFetch(`/admin/ops/traces-list?${params.toString()}`);
  const body = (await res.json()) as { spans?: TraceSpan[] };
  // The list has no entity filter; the stock endpoint applied it server-side.
  const spans = (Array.isArray(body.spans) ? body.spans : []).filter(
    (span) => span.entityType == null || span.entityType === entityType,
  );
  const groups = groupTraceSpans(spans);
  // Summed from the groups, so the lane total and the per-agent breakdown agree.
  const total = groups.reduce((sum, g) => sum + g.total, 0);
  return { total, groups, byAgentAvailable: true };
}

function groupTraceSpans(spans: TraceSpan[]) {
  const groups = new Map<string | null, TraceGroup>();
  for (const span of spans) {
    const slug = stringOrNull(span.entityId) ?? stringOrNull(span.rootEntityId);
    const name =
      stringOrNull(span.entityName) ??
      stringOrNull(span.rootEntityName) ??
      stringOrNull(span.entityId) ??
      stringOrNull(span.rootEntityId) ??
      "Unknown";
    const group = groups.get(slug) ?? {
      slug,
      name,
      completed: 0,
      errors: 0,
      running: 0,
      total: 0,
    };
    if (span.status === "error") {
      group.errors += 1;
    } else if (span.status === "running") {
      group.running += 1;
    } else {
      group.completed += 1;
    }
    group.total += 1;
    groups.set(slug, group);
  }
  return [...groups.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}
