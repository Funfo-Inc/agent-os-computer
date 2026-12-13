import "server-only";

import {
  earliestAvailableDay,
  effectiveObservabilityRetentionDays,
} from "@/lib/observability/retention";
import { presignGet } from "@/lib/r2/client";
import { RuntimeHttpError, tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

import type { TraceSpan } from "./trace-normalize";

/**
 * Archive-side trace queries (docs/plans/observability-history.md): resolve
 * which Parquet partitions a date range needs from the manifest, presign GETs,
 * and have the tenant runtime reconstruct spans from them. The runtime holds
 * no R2 credentials; the control plane never parses Parquet.
 */

/** Mirror of the runtime's cap; enforced here so the error is friendly. */
export const MAX_ARCHIVE_PARTITIONS = 62;

export type ArchiveRangeInfo = {
  minDay: string | null;
  maxDay: string | null;
  partitionDays: number;
  /** The workspace's hot-store window, in days. */
  retentionDays: number;
  /** Oldest day any trace history exists for, across BOTH stores. */
  earliestDay: string;
};

/**
 * Manifest bounds for the tenant's span archive, plus the coverage floor the
 * export dialog quotes. Supabase-only — this never touches the runtime, so it
 * can be fetched on page load without waking a sleeping agent computer.
 */
export async function archiveRange(tenantId: string): Promise<ArchiveRangeInfo> {
  const admin = supabaseAdmin();
  const [partitions, runtimeRow] = await Promise.all([
    admin
      .from("observability_archive_partitions")
      .select("day")
      .eq("tenant_id", tenantId)
      .eq("domain", "spans")
      .order("day", { ascending: true }),
    admin
      .from("workspace_runtimes")
      .select("observability_retention_days")
      .eq("tenant_id", tenantId)
      .maybeSingle(),
  ]);
  if (partitions.error) throw new Error(partitions.error.message);
  const days = (partitions.data ?? []).map((r) => String((r as { day: string }).day));
  const retentionDays = effectiveObservabilityRetentionDays(
    (runtimeRow.data as { observability_retention_days?: number | null } | null)
      ?.observability_retention_days ?? null,
  );
  const minDay = days[0] ?? null;
  return {
    minDay,
    maxDay: days[days.length - 1] ?? null,
    partitionDays: days.length,
    retentionDays,
    earliestDay: earliestAvailableDay(minDay, retentionDays),
  };
}


/**
 * Presigned GETs for one domain's partitions covering [startDay, endDay],
 * padded one day each side: a span whose events straddle midnight has rows in
 * two partitions, and reconstruction needs both to see its start AND its end.
 */
export async function resolvePartitionUrls(
  tenantId: string,
  startDay: string,
  endDay: string,
  domain: "spans" | "metrics" = "spans",
): Promise<string[]> {
  const admin = supabaseAdmin();
  const pad = (day: string, deltaDays: number) => {
    const d = new Date(`${day}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + deltaDays);
    return d.toISOString().slice(0, 10);
  };
  const { data, error } = await admin
    .from("observability_archive_partitions")
    .select("day, r2_key")
    .eq("tenant_id", tenantId)
    .eq("domain", domain)
    .gte("day", pad(startDay, -1))
    .lte("day", pad(endDay, 1))
    .order("day", { ascending: true });
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as { day: string; r2_key: string }[];
  if (rows.length > MAX_ARCHIVE_PARTITIONS) {
    throw new ArchiveRangeTooLargeError(rows.length);
  }
  return Promise.all(rows.map((r) => presignGet(r.r2_key, { expiresIn: 600 })));
}

export class ArchiveRangeTooLargeError extends Error {
  constructor(count: number) {
    super(
      `date range needs ${count} partitions (max ${MAX_ARCHIVE_PARTITIONS}) — narrow the range`,
    );
  }
}

type RuntimeArchiveResponse = {
  ok?: boolean;
  error?: string;
  spans?: (TraceSpan & { status?: string })[];
  pagination?: { total?: number; page?: number; perPage?: number };
};

export type ArchiveListResult = {
  spans: TraceSpan[];
  total: number;
  page: number;
  perPage: number;
};

export async function archiveTraceList(input: {
  tenantId: string;
  startDay: string;
  endDay: string;
  /** Exact bounds within those UTC days; whole days when omitted. */
  start?: string;
  end?: string;
  status?: "success" | "error" | "running" | null;
  page: number;
  perPage: number;
}): Promise<ArchiveListResult> {
  const getUrls = await resolvePartitionUrls(input.tenantId, input.startDay, input.endDay);
  if (getUrls.length === 0) {
    return { spans: [], total: 0, page: input.page, perPage: input.perPage };
  }
  const body = await callArchiveQuery(input.tenantId, {
    getUrls,
    mode: "list",
    start: input.start ?? `${input.startDay}T00:00:00Z`,
    end: input.end ?? `${input.endDay}T23:59:59Z`,
    ...(input.status ? { status: input.status } : {}),
    page: input.page,
    perPage: input.perPage,
  });
  return {
    spans: body.spans ?? [],
    total: body.pagination?.total ?? body.spans?.length ?? 0,
    page: body.pagination?.page ?? input.page,
    perPage: body.pagination?.perPage ?? input.perPage,
  };
}

export async function archiveTraceDetail(input: {
  tenantId: string;
  traceId: string;
  startDay: string;
  endDay: string;
}): Promise<TraceSpan[]> {
  const getUrls = await resolvePartitionUrls(input.tenantId, input.startDay, input.endDay);
  if (getUrls.length === 0) return [];
  const body = await callArchiveQuery(input.tenantId, {
    getUrls,
    mode: "trace",
    traceId: input.traceId,
  });
  return body.spans ?? [];
}

async function callArchiveQuery(
  tenantId: string,
  payload: Record<string, unknown>,
): Promise<RuntimeArchiveResponse> {
  const { response } = await tenantRuntimeFetch(
    tenantId,
    "/admin/observability/archive/query",
    {
      method: "POST",
      body: JSON.stringify(payload),
      // Archive reads must never wake a sleeping box... except they must run
      // SOMEWHERE, and the runtime is the only DuckDB we have. Waking for an
      // explicit user request (they clicked into the Archive tab) is the
      // intended behavior — this is an active read.
    },
  );
  const body = (await response.json().catch(() => ({}))) as RuntimeArchiveResponse;
  if (!response.ok || !body.ok) {
    throw new RuntimeHttpError(
      response.ok ? 500 : response.status,
      body.error ?? "",
      `archive query failed (${response.status}): ${body.error ?? "unknown"}`,
    );
  }
  return body;
}
