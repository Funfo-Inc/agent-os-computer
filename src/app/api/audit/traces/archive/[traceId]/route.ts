import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { scopeTraceSpans } from "@/lib/observability/trace-access";
import { RuntimeHttpError, runtimeProxyFailureStatus } from "@/lib/runtime/client";
import {
  ArchiveRangeTooLargeError,
  archiveRange,
  archiveTraceDetail,
} from "@/lib/observability/archive-query";
import { liveTraceDetail } from "@/lib/observability/live-traces";
import { loadSessionLookup, normalizeSpan, type TraceSpan } from "@/lib/observability/trace-normalize";
import { splitDayRange, traceWindow } from "@/lib/observability/trace-range";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 120;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Full span tree of one trace from the date-range lane, in the live detail
 * response shape. The client passes the same start/end days its list view
 * used: when that range reaches days still in the hot store, the trace is
 * looked up there first (a cheap single-trace read), then in the partitions.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ traceId: string }> },
) {
  const { traceId } = await params;
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  if (tenant.role !== "owner" && tenant.role !== "admin") {
    return NextResponse.json(
      { error: "only an agent computer owner or admin can view audit traces" },
      { status: 403, headers: NO_STORE },
    );
  }
  const query = request.nextUrl.searchParams;
  const window = traceWindow(
    query.get("start") ?? "",
    query.get("end") ?? "",
    query.get("startAt"),
    query.get("endAt"),
  );
  if (!traceId || !window) {
    return NextResponse.json(
      { error: "traceId plus start/end days (YYYY-MM-DD) required" },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const { startDay, endDay } = window;
    const { maxDay } = await archiveRange(tenant.tenantId);
    const split = splitDayRange(startDay, endDay, maxDay);
    let spans: TraceSpan[] = [];
    if (split.hot) {
      spans = await liveTraceDetail(tenant.tenantId, traceId, { wake: true }).catch((error) => {
        if (error instanceof RuntimeHttpError && error.status === 404) return [];
        throw error;
      });
    }
    if (spans.length === 0 && split.archive) {
      spans = await archiveTraceDetail({
        tenantId: tenant.tenantId,
        traceId,
        startDay,
        endDay,
      });
    }
    spans = await scopeTraceSpans(spans, { tenantId: tenant.tenantId, userId: tenant.userId, role: tenant.role });
    const sessionLookup = await loadSessionLookup({
      tenantId: tenant.tenantId,
      currentUserId: tenant.userId,
      currentUserEmail: tenant.userEmail,
      spans,
    });
    return NextResponse.json(
      { traceId, spans: spans.map((span) => normalizeSpan(span, sessionLookup)) },
      { headers: NO_STORE },
    );
  } catch (error) {
    if (error instanceof ArchiveRangeTooLargeError) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: NO_STORE });
    }
    return NextResponse.json(
      {
        error: "archive trace detail fetch failed",
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: runtimeProxyFailureStatus(error), headers: NO_STORE },
    );
  }
}
