import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { ArchiveRangeTooLargeError } from "@/lib/observability/archive-query";
import {
  exportAgentRuns,
  RuntimeExportUnavailableError,
} from "@/lib/observability/run-export";
import { agentRunsToCsv, exportFilename } from "@/lib/observability/run-export-csv";
import { parseTraceStatus } from "@/lib/observability/trace-normalize";
import { RuntimeAsleepError } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 300;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * One agent's runs over a date range, as CSV — the Traces page's Export
 * control. Reads whichever store holds each day (hot DuckDB and/or archived
 * Parquet); see src/lib/observability/run-export.ts.
 *
 * The truncation verdict rides in a header rather than the body, because the
 * body is a file: the caller downloads it either way and warns beside it.
 */
export async function GET(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  // Same gate as the rest of Audit: traces expose every member's agent activity.
  if (tenant.role !== "owner" && tenant.role !== "admin") {
    return NextResponse.json(
      { error: "only an agent computer owner or admin can export audit traces" },
      { status: 403, headers: NO_STORE },
    );
  }

  const params = request.nextUrl.searchParams;
  const agentSlug = (params.get("agent") ?? "").trim();
  const startDay = params.get("start") ?? "";
  const endDay = params.get("end") ?? "";
  if (!agentSlug) {
    return NextResponse.json({ error: "agent required" }, { status: 400, headers: NO_STORE });
  }
  if (!DAY_RE.test(startDay) || !DAY_RE.test(endDay) || startDay > endDay) {
    return NextResponse.json(
      { error: "start and end must be YYYY-MM-DD with start <= end" },
      { status: 400, headers: NO_STORE },
    );
  }
  const status = parseTraceStatus(params.get("status"));

  // The display name is the fallback match for spans recorded without an
  // entity id, so resolve it from the agent index rather than trusting a
  // caller-supplied name.
  const { data: agentRow } = await supabaseAdmin()
    .from("agents")
    .select("slug, name")
    .eq("tenant_id", tenant.tenantId)
    .eq("slug", agentSlug)
    .maybeSingle();
  if (!agentRow) {
    return NextResponse.json(
      { error: `no agent named ${agentSlug} in this agent computer` },
      { status: 404, headers: NO_STORE },
    );
  }
  const agentName = typeof agentRow.name === "string" ? agentRow.name : null;

  try {
    const result = await exportAgentRuns({
      tenantId: tenant.tenantId,
      agentId: agentSlug,
      agentName,
      startDay,
      endDay,
      status,
      currentUserId: tenant.userId,
      currentUserEmail: tenant.userEmail,
    });
    const filename = exportFilename(agentName ?? agentSlug, startDay, endDay);
    return new NextResponse(agentRunsToCsv(result.rows), {
      status: 200,
      headers: {
        ...NO_STORE,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "X-Export-Rows": String(result.rows.length),
        "X-Export-Truncated": result.truncated ? "true" : "false",
      },
    });
  } catch (error) {
    if (error instanceof ArchiveRangeTooLargeError) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: NO_STORE });
    }
    if (error instanceof RuntimeExportUnavailableError) {
      return NextResponse.json({ error: error.message }, { status: 409, headers: NO_STORE });
    }
    if (error instanceof RuntimeAsleepError) {
      return NextResponse.json(
        { error: error.message, asleep: true },
        { status: 503, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      {
        error: "trace export failed",
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 502, headers: NO_STORE },
    );
  }
}
