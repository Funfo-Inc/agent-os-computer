import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { runtimeProxyFailureStatus } from "@/lib/runtime/client";
import { loadBackgroundRunVolume } from "@/lib/usage/background-runs";
import {
  mergeTokenUsage,
  mergeTraceGroups,
  runtimeWindowAfter,
  sumDailyUsage,
} from "@/lib/usage/daily-usage";
import { loadDailyUsage } from "@/lib/usage/daily-usage-store";
import {
  isAsleep,
  loadTokenAggregate,
  loadTokenUsageByAgent,
  loadTraceVolume,
  makeRuntimeClient,
  numberOrZero,
  type DateWindow,
  type TraceVolume,
} from "@/lib/usage/runtime-usage";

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

type MetricsRange = keyof typeof RANGES;

export async function GET(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const range = parseRange(request.nextUrl.searchParams.get("range"));
  const window = dateWindowForRange(range);
  const runtime = makeRuntimeClient(tenant.tenantId);

  // Background-run outcomes come from the control-plane DB, NOT the runtime,
  // so they survive the two cases the trace lane can't report: an asleep
  // runtime, and runs that died abnormally (an OOM-killed run leaves its root
  // span stuck "running" — or no trace at all — while the reconciler stamps
  // the authoritative `failed` here).
  // Days the runtime has already archived are counted from the daily rollups
  // the retention sweep records; the runtime is asked only for the rest.
  const [backgroundRuns, daily] = await Promise.all([
    loadBackgroundRunVolume(tenant.tenantId, window, tenant.userId),
    loadDailyUsage(tenant.tenantId, window),
  ]);
  const runtimeWindow = runtimeWindowAfter(window, daily.lastHotDay);
  const rollup = sumDailyUsage(daily.rows, window);

  // Runtime-lane metrics (Mastra Observability inside the container). If the
  // runtime is asleep these throw — we flag `asleep` and fall back to zeros.
  let runtimeAsleep = false;
  let agentTraces: TraceVolume = { total: 0, groups: [], byAgentAvailable: true };
  let tokenAggregate: Awaited<ReturnType<typeof loadTokenAggregate>> = {};
  let tokenUsage: Awaited<ReturnType<typeof loadTokenUsageByAgent>> = [];
  try {
    if (runtimeWindow) {
      [agentTraces, tokenAggregate, tokenUsage] = await Promise.all([
        loadTraceVolume(runtime, runtimeWindow, "agent"),
        loadTokenAggregate(runtime, runtimeWindow),
        loadTokenUsageByAgent(runtime, runtimeWindow),
      ]);
    }
  } catch (error) {
    if (isAsleep(error)) {
      runtimeAsleep = true;
    } else {
      return NextResponse.json(
        {
          error: "observability fetch failed",
          detail: error instanceof Error ? error.message : String(error),
        },
        { status: runtimeProxyFailureStatus(error), headers: NO_STORE },
      );
    }
  }

  const rollupRuns = rollup.reduce((sum, a) => sum + a.runs, 0);
  const rollupTokens = rollup.reduce((sum, a) => sum + a.inputTokens + a.outputTokens, 0);
  const traceGroups = agentTraces.byAgentAvailable
    ? mergeTraceGroups(agentTraces.groups, rollup)
    : [];
  const totalAgentRuns = agentTraces.total + rollupRuns;
  const totalTokens = numberOrZero(tokenAggregate.value) + rollupTokens;
  // The runtime's period comparison only describes its own slice of the window.
  const comparable = rollupTokens === 0 && runtimeWindow === window;
  return NextResponse.json(
    {
      asleep: runtimeAsleep,
      range,
      rangeLabel: RANGES[range].label,
      start: window.start,
      end: window.end,
      summary: {
        totalAgentRuns: {
          value: totalAgentRuns,
          previousValue: null,
          changePercent: null,
        },
        runtimeRuns: agentTraces.total,
        totalTokens: {
          value: totalTokens,
          previousValue: comparable ? tokenAggregate.previousValue ?? null : null,
          changePercent: comparable ? tokenAggregate.changePercent ?? null : null,
        },
      },
      traceVolume: {
        totalRuns: totalAgentRuns,
        agents: traceGroups,
        byAgentAvailable: agentTraces.byAgentAvailable,
        // Tool-call counts aren't available from a single query (the /traces
        // endpoint filters on the root span, never a tool), so the Tools view
        // was dropped. Field kept empty for response-shape compatibility.
        tools: [],
      },
      tokenUsage: {
        totalTokens,
        estimatedCost: tokenAggregate.estimatedCost ?? null,
        costUnit: tokenAggregate.costUnit ?? null,
        agents: mergeTokenUsage(tokenUsage, rollup),
      },
      backgroundRuns,
      updatedAt: new Date().toISOString(),
    },
    { headers: NO_STORE },
  );
}

function parseRange(input: string | null): MetricsRange {
  return input === "1h" || input === "7d" || input === "30d" ? input : "24h";
}

function dateWindowForRange(range: MetricsRange): DateWindow {
  const end = new Date();
  const start = new Date(end.getTime() - RANGES[range].ms);
  return { start: start.toISOString(), end: end.toISOString() };
}
