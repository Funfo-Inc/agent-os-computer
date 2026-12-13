import { NextResponse, type NextRequest } from "next/server";
import { currentTenant } from "@/lib/api/current-tenant";
import { isLocalEdition } from "@/lib/local-edition";
import { ADMIN_AGENT_SLUGS } from "@/lib/mastra/default-agents";
import { readUsagePages } from "@/lib/usage/read-usage-pages";
import { supabaseAdmin } from "@/lib/supabase/server";
import { loadDailyUsage } from "@/lib/usage/daily-usage-store";
import {
  runtimeWindowAfter,
  type DailyUsageRow,
} from "@/lib/usage/daily-usage";
import { isAsleep, makeRuntimeClient } from "@/lib/usage/runtime-usage";
import {
  buildTrendBuckets,
  loadTokenSeries,
  memberSummary,
  trendInterval,
  trendWindow,
  type UsageTrends,
} from "@/lib/usage/usage-trends";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok)
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers },
    );
  if (tenant.role !== "owner" && tenant.role !== "admin") {
    return NextResponse.json(
      { error: "Only agent computer admins can view usage trends." },
      { status: 403, headers },
    );
  }
  const param = request.nextUrl.searchParams.get("range");
  const range =
    param === "1h" || param === "7d" || param === "30d" ? param : "24h";
  const window = trendWindow(range);
  const [membersResult, agentsResult, dailyResult] = await Promise.allSettled([
    readUsagePages((from, to) =>
      supabaseAdmin()
        .from("tenant_members")
        .select("created_at")
        .eq("tenant_id", tenant.tenantId)
        .order("created_at")
        .order("user_id")
        .range(from, to),
    ),
    // Synced API copies (`kind = 'serverless'`) mirror a standard agent; count each agent once.
    readUsagePages((from, to) => {
      const query = supabaseAdmin()
        .from("agents")
        .select("created_at")
        .eq("tenant_id", tenant.tenantId)
        .eq("kind", "standard");
      // A local edition lists no team administrator (edition-roster.ts), so
      // the count beside "active agents" leaves it out too.
      return (isLocalEdition() ? query.not("slug", "in", `(${[...ADMIN_AGENT_SLUGS].join(",")})`) : query)
        .order("created_at")
        .order("id")
        .range(from, to);
    }),
    loadDailyUsage(tenant.tenantId, window, { strict: true }),
  ]);
  const members =
    membersResult.status === "fulfilled" ? membersResult.value : null;
  const agents =
    agentsResult.status === "fulfilled" ? agentsResult.value : null;
  if (agentsResult.status === "rejected")
    console.warn("[usage-trends] agent counts unavailable", agentsResult.reason);
  const daily: DailyUsageRow[] =
    dailyResult.status === "fulfilled" ? dailyResult.value.rows : [];
  const interval = trendInterval(range, daily);
  let tokensStatus: UsageTrends["tokensStatus"] = "complete";
  let missingFrom: string | null = null;
  let series: Awaited<ReturnType<typeof loadTokenSeries>> = {
    input: [],
    output: [],
  };
  if (dailyResult.status === "rejected") {
    tokensStatus = "unavailable";
    missingFrom = window.start;
    console.warn(
      "[usage-trends] archived usage unavailable",
      dailyResult.reason,
    );
  } else {
    const liveWindow = runtimeWindowAfter(window, dailyResult.value.lastHotDay);
    if (liveWindow) {
      try {
        series = await loadTokenSeries(
          makeRuntimeClient(tenant.tenantId),
          liveWindow,
          interval,
        );
      } catch (error) {
        tokensStatus = isAsleep(error) ? "asleep" : "unavailable";
        missingFrom = liveWindow.start;
        if (!isAsleep(error))
          console.warn("[usage-trends] live usage unavailable", error);
      }
    }
  }
  const body: UsageTrends = {
    ...window,
    interval,
    tokensStatus,
    members: members ? memberSummary(members, window) : null,
    buckets: buildTrendBuckets({
      window,
      interval,
      members,
      agents,
      daily,
      ...series,
      missingFrom,
    }),
  };
  return NextResponse.json(body, { headers });
}
