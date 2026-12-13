import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { scopeTraceSpans } from "@/lib/observability/trace-access";
import { runtimeProxyFailureStatus } from "@/lib/runtime/client";
import {
  ArchiveRangeTooLargeError,
  archiveRange,
  archiveTraceList,
} from "@/lib/observability/archive-query";
import { liveTraceList } from "@/lib/observability/live-traces";
import {
  loadSessionLookup,
  normalizeTrace,
  parseTraceStatus,
  type TraceSpan,
} from "@/lib/observability/trace-normalize";
import {
  hotWindow,
  splitDayRange,
  stitchedHasMore,
  stitchedPage,
  traceWindow,
} from "@/lib/observability/trace-range";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 120;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Traces for a day range (the Archive lane's date picker): the same list shape
 * as `/api/audit/traces`. Days the retention sweep has archived are read from
 * Parquet partitions on R2 through the tenant runtime; days after the newest
 * archived one are read from the runtime's hot store, and a range spanning
 * both is stitched newest-first. `startAt`/`endAt` are the instants of the
 * viewer's local days; `start`/`end` alone are read as whole UTC days. See
 * docs/plans/observability-history.md.
 */
export async function GET(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  // Same gate as the live Traces lane: spans expose members' activity.
  if (tenant.role !== "owner" && tenant.role !== "admin") {
    return NextResponse.json(
      { error: "only an agent computer owner or admin can view audit traces" },
      { status: 403, headers: NO_STORE },
    );
  }

  const params = request.nextUrl.searchParams;
  const window = traceWindow(
    params.get("start") ?? "",
    params.get("end") ?? "",
    params.get("startAt"),
    params.get("endAt"),
  );
  if (!window) {
    return NextResponse.json(
      { error: "start and end must be YYYY-MM-DD (or startAt/endAt instants) with start <= end" },
      { status: 400, headers: NO_STORE },
    );
  }
  const { startDay, endDay } = window;
  const status = parseTraceStatus(request.nextUrl.searchParams.get("status"));
  const page = parseNonNegative(request.nextUrl.searchParams.get("page"), 0);
  const perPage = Math.min(
    100,
    Math.max(1, parseNonNegative(request.nextUrl.searchParams.get("perPage"), 25)),
  );

  try {
    const { maxDay } = await archiveRange(tenant.tenantId);
    const split = splitDayRange(startDay, endDay, maxDay);
    const archiveList = (archivePage: number, archivePerPage: number) =>
      archiveTraceList({
        tenantId: tenant.tenantId,
        startDay,
        endDay,
        start: window.start,
        end: window.end,
        status,
        page: archivePage,
        perPage: archivePerPage,
      });
    // An explicit date-range request wakes a sleeping box, like the archive
    // query itself does.
    const hotList = (hotPage: number) =>
      liveTraceList({
        tenantId: tenant.tenantId,
        ...hotWindow(window, split.hot!),
        status,
        page: hotPage,
        perPage,
        wake: true,
      });

    let spans: TraceSpan[];
    let total: number;
    let hasMore: boolean;
    let pageCount: number;
    if (!split.hot) {
      const result = await archiveList(page, perPage);
      spans = result.spans;
      total = result.total;
      hasMore = (page + 1) * perPage < total;
      pageCount = Math.ceil(total / perPage);
    } else if (!split.archive) {
      const result = await hotList(page);
      spans = result.spans;
      total = result.total;
      hasMore = (page + 1) * perPage < total;
      pageCount = Math.ceil(total / perPage);
    } else {
      const hot = await hotList(page);
      const lane = stitchedPage(page, perPage, hot.total);
      let archiveTotal: number;
      if (lane.lane === "hot") {
        spans = hot.spans;
        archiveTotal = (await archiveList(0, 1)).total;
      } else {
        const archived = await archiveList(lane.page, perPage);
        spans = archived.spans;
        archiveTotal = archived.total;
      }
      total = hot.total + archiveTotal;
      hasMore = stitchedHasMore(page, perPage, hot.total, archiveTotal);
      pageCount = Math.ceil(hot.total / perPage) + Math.ceil(archiveTotal / perPage);
    }
    spans = await scopeTraceSpans(spans, { tenantId: tenant.tenantId, userId: tenant.userId, role: tenant.role });
    const sessionLookup = await loadSessionLookup({
      tenantId: tenant.tenantId,
      currentUserId: tenant.userId,
      currentUserEmail: tenant.userEmail,
      spans,
    });
    return NextResponse.json(
      {
        start: startDay,
        end: endDay,
        status: status ?? "all",
        page,
        perPage,
        total,
        hasMore,
        pageCount,
        traces: spans.map((span) => normalizeTrace(span, sessionLookup)),
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    if (error instanceof ArchiveRangeTooLargeError) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: NO_STORE });
    }
    return NextResponse.json(
      {
        error: "archive trace fetch failed",
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: runtimeProxyFailureStatus(error), headers: NO_STORE },
    );
  }
}

function parseNonNegative(input: string | null, fallback: number): number {
  const value = Number.parseInt(input ?? "", 10);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}
