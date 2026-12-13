import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { liveTraceList } from "@/lib/observability/live-traces";
import { scopeTraceSpans } from "@/lib/observability/trace-access";
import {
  loadSessionLookup,
  normalizeTrace,
  parseTraceStatus,
} from "@/lib/observability/trace-normalize";
import { RuntimeAsleepError, runtimeProxyFailureStatus } from "@/lib/runtime/client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const RANGES = {
  "1h": { label: "Last hour", ms: 60 * 60 * 1000 },
  "24h": { label: "Last 24 hours", ms: 24 * 60 * 60 * 1000 },
  "7d": { label: "Last 7 days", ms: 7 * 24 * 60 * 60 * 1000 },
  "30d": { label: "Last 30 days", ms: 30 * 24 * 60 * 60 * 1000 },
} as const;

type AuditTraceRange = keyof typeof RANGES;

export async function GET(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  // Audit is an administrative surface. Other members' traces stay listed
  // but redacted: the admin role never opens a conversation's content.
  if (tenant.role !== "owner" && tenant.role !== "admin") {
    return NextResponse.json(
      { error: "only an agent computer owner or admin can view audit traces" },
      { status: 403, headers: NO_STORE },
    );
  }

  const range = parseRange(request.nextUrl.searchParams.get("range"));
  const status = parseTraceStatus(request.nextUrl.searchParams.get("status"));
  const page = parseNonNegativeInteger(request.nextUrl.searchParams.get("page"), 0);
  const perPage = clamp(parsePositiveInteger(request.nextUrl.searchParams.get("perPage"), 25), 1, 100);
  const window = dateWindowForRange(range);

  try {
    const list = await liveTraceList({
      tenantId: tenant.tenantId,
      start: window.start,
      end: window.end,
      status,
      page,
      perPage,
    });
    const spans = await scopeTraceSpans(list.spans, { tenantId: tenant.tenantId, userId: tenant.userId, role: tenant.role });
    const sessionLookup = await loadSessionLookup({
      tenantId: tenant.tenantId,
      currentUserId: tenant.userId,
      currentUserEmail: tenant.userEmail,
      spans,
    });
    return NextResponse.json(
      {
        range,
        rangeLabel: RANGES[range].label,
        status: status ?? "all",
        page: list.page,
        perPage: list.perPage,
        total: list.total,
        hasMore: list.hasMore,
        pageCount: Math.ceil(list.total / list.perPage),
        traces: spans.map((span) => normalizeTrace(span, sessionLookup)),
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    if (error instanceof RuntimeAsleepError) {
      return NextResponse.json(
        { error: error.message, asleep: true },
        { status: 503, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      {
        error: "trace fetch failed",
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: runtimeProxyFailureStatus(error), headers: NO_STORE },
    );
  }
}

function parseRange(input: string | null): AuditTraceRange {
  return input === "1h" || input === "7d" || input === "30d" ? input : "24h";
}

function dateWindowForRange(range: AuditTraceRange) {
  const end = new Date();
  const start = new Date(end.getTime() - RANGES[range].ms);
  return { start: start.toISOString(), end: end.toISOString() };
}

function parseNonNegativeInteger(input: string | null, fallback: number): number {
  const value = Number.parseInt(input ?? "", 10);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function parsePositiveInteger(input: string | null, fallback: number): number {
  const value = Number.parseInt(input ?? "", 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
