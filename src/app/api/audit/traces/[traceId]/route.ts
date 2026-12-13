import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { liveTraceDetail } from "@/lib/observability/live-traces";
import { scopeTraceSpans } from "@/lib/observability/trace-access";
import { loadSessionLookup, normalizeSpan } from "@/lib/observability/trace-normalize";
import { RuntimeAsleepError, runtimeProxyFailureStatus } from "@/lib/runtime/client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = { params: Promise<{ traceId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { traceId } = await params;
  if (!traceId) {
    return NextResponse.json({ error: "traceId is required" }, { status: 400, headers: NO_STORE });
  }

  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  // Administrative access does not grant access to another member's payloads.
  if (tenant.role !== "owner" && tenant.role !== "admin") {
    return NextResponse.json(
      { error: "only an agent computer owner or admin can view audit traces" },
      { status: 403, headers: NO_STORE },
    );
  }

  try {
    const spans = await scopeTraceSpans(await liveTraceDetail(tenant.tenantId, traceId), {
      tenantId: tenant.tenantId, userId: tenant.userId, role: tenant.role,
    });
    const sessionLookup = await loadSessionLookup({
      tenantId: tenant.tenantId,
      currentUserId: tenant.userId,
      currentUserEmail: tenant.userEmail,
      spans,
    });

    return NextResponse.json(
      {
        traceId,
        spans: spans.map((span) => normalizeSpan(span, sessionLookup)),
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
        error: "trace detail fetch failed",
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: runtimeProxyFailureStatus(error), headers: NO_STORE },
    );
  }
}
