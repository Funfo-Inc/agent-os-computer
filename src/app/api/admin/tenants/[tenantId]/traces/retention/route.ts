import { NextResponse } from "next/server";

import { jsonError, requireTenantRuntime } from "@/lib/api/tenant-route-guard";
import {
  MAX_OBSERVABILITY_RETENTION_DAYS,
  MIN_OBSERVABILITY_RETENTION_DAYS,
  OBSERVABILITY_RETENTION_WARN_DAYS,
  effectiveObservabilityRetentionDays,
} from "@/lib/observability/retention";
import { presignGet } from "@/lib/r2/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** Raw partitions offered under the page's export disclosure. */
const MAX_PARTITIONS = 60;

export type TracePartitionRow = {
  id: string;
  domain: string;
  day: string;
  bytes: number;
  rows: number;
};

export type TraceRetentionResult = {
  ok: true;
  /** The window actually applied (a workspace choice, or the fleet default). */
  retentionDays: number;
  /** True when the workspace has never chosen and is following the default. */
  usingFleetDefault: boolean;
  minRetentionDays: number;
  maxRetentionDays: number;
  /** Above this the UI warns about the hot store's query budget. */
  warnRetentionDays: number;
  /**
   * What the archive holds. `days` counts distinct UTC days, not partitions —
   * one day produces up to five (one per event domain), and the operator
   * thinks in days.
   */
  coverage: {
    days: number;
    partitions: number;
    rows: number;
    bytes: number;
    oldestDay: string | null;
    newestDay: string | null;
  };
  /** Newest partitions, for the raw-export disclosure. */
  partitions: TracePartitionRow[];
};

/**
 * Trace retention + what the archive already holds, for Settings → Agent
 * computer → Data retention.
 *
 * Read-only and Supabase-only: the manifest is the control plane's source of
 * truth for what history exists, so this never touches R2 or wakes the agent
 * computer. Reading the traces themselves is the Audit → Traces Archive view's
 * job; this page only reports coverage and links there.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantRuntime(tenantId, "admin");
  if (!guard.ok) return guard.response;

  const admin = supabaseAdmin();

  const { data: runtimeRow } = await admin
    .from("workspace_runtimes")
    .select("observability_retention_days")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  const choice = runtimeRow?.observability_retention_days ?? null;

  const { data: rows, error } = await admin
    .from("observability_archive_partitions")
    .select("id, domain, day, bytes, rows")
    .eq("tenant_id", tenantId)
    .order("day", { ascending: false });
  if (error) return jsonError(error.message, 500);

  const days = new Set<string>();
  const coverage = {
    days: 0,
    partitions: 0,
    rows: 0,
    bytes: 0,
    oldestDay: null as string | null,
    newestDay: null as string | null,
  };
  for (const r of rows ?? []) {
    const day = r.day as string;
    days.add(day);
    coverage.partitions += 1;
    coverage.rows += Number(r.rows ?? 0);
    coverage.bytes += Number(r.bytes ?? 0);
    if (coverage.oldestDay === null || day < coverage.oldestDay) coverage.oldestDay = day;
    if (coverage.newestDay === null || day > coverage.newestDay) coverage.newestDay = day;
  }
  coverage.days = days.size;

  const result: TraceRetentionResult = {
    ok: true,
    retentionDays: effectiveObservabilityRetentionDays(choice),
    usingFleetDefault: choice === null,
    minRetentionDays: MIN_OBSERVABILITY_RETENTION_DAYS,
    maxRetentionDays: MAX_OBSERVABILITY_RETENTION_DAYS,
    warnRetentionDays: OBSERVABILITY_RETENTION_WARN_DAYS,
    coverage,
    partitions: (rows ?? []).slice(0, MAX_PARTITIONS).map((r) => ({
      id: r.id as string,
      domain: r.domain as string,
      day: r.day as string,
      bytes: Number(r.bytes ?? 0),
      rows: Number(r.rows ?? 0),
    })),
  };
  return NextResponse.json(result, { headers: NO_STORE });
}

/**
 * Set this workspace's trace retention window.
 *
 * There is no "off": the hot store is what DuckDB queries under a fixed memory
 * budget, so an unbounded window is the outage the archive was built to end.
 * The ceiling is enforced here as well as in the DB constraint and the UI.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantRuntime(tenantId, "admin");
  if (!guard.ok) return guard.response;

  const body = (await request.json().catch(() => ({}))) as { retentionDays?: unknown };
  const raw = body.retentionDays;
  if (typeof raw !== "number" || !Number.isInteger(raw)) {
    return jsonError("retentionDays must be an integer", 400);
  }
  if (raw < MIN_OBSERVABILITY_RETENTION_DAYS || raw > MAX_OBSERVABILITY_RETENTION_DAYS) {
    return jsonError(
      `retentionDays must be between ${MIN_OBSERVABILITY_RETENTION_DAYS} and ${MAX_OBSERVABILITY_RETENTION_DAYS}`,
      400,
    );
  }

  const { error } = await supabaseAdmin()
    .from("workspace_runtimes")
    .update({ observability_retention_days: raw })
    .eq("tenant_id", tenantId);
  if (error) return jsonError(error.message, 500);

  return NextResponse.json({ ok: true, retentionDays: raw }, { headers: NO_STORE });
}

/**
 * Mint a short-lived download URL for one raw Parquet partition.
 *
 * Secondary to the Archive view — this is the export hatch for someone who
 * wants the data in their own tools, not the way to read a trace. Scoped to
 * the tenant so a partition id from another workspace resolves to nothing.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  // The owner only. A span file holds whole turns (prompts, replies, tool
  // input and output) of every member's conversations, private agents
  // included, with none of the filtering the Audit views apply, and the admin
  // role opens no member's content. Admins still see the list and set how
  // long traces are kept.
  const guard = await requireTenantRuntime(tenantId, "owner");
  if (!guard.ok) return guard.response;

  const body = (await request.json().catch(() => ({}))) as { partitionId?: unknown };
  if (typeof body.partitionId !== "string" || !body.partitionId) {
    return jsonError("partitionId required", 400);
  }

  const { data, error } = await supabaseAdmin()
    .from("observability_archive_partitions")
    .select("domain, day, r2_key")
    .eq("tenant_id", tenantId)
    .eq("id", body.partitionId)
    .maybeSingle();
  if (error) return jsonError(error.message, 500);
  if (!data) return jsonError("partition not found", 404);

  const downloadUrl = await presignGet(data.r2_key as string, {
    expiresIn: 300,
    downloadFilename: `${data.domain}-${data.day}.parquet`,
  });
  return NextResponse.json({ ok: true, downloadUrl }, { headers: NO_STORE });
}
