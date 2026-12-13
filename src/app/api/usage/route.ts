import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { supabaseAdmin } from "@/lib/supabase/server";
import { usageAgentDirectory } from "@/lib/usage/agent-directory";
import { loadBackgroundRunVolume } from "@/lib/usage/background-runs";
import { mergeTokenUsage, runtimeWindowAfter, sumDailyUsage } from "@/lib/usage/daily-usage";
import { loadDailyUsage } from "@/lib/usage/daily-usage-store";
import {
  getRuntimeTokenUsage,
  type DateWindow,
  type RuntimeTokenUsage,
} from "@/lib/usage/runtime-usage";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * Token usage for the Audit → Overview page: runtime agents (Mastra
 * Observability metrics, read live from the runtime — "asleep" when the box is
 * scaled to zero), plus the daily rollups the retention sweep recorded for days
 * the runtime has already archived. Any member may read it.
 */

const NO_STORE = { "Cache-Control": "no-store" } as const;
const RANGES = {
  "1h": { label: "Last hour", ms: 60 * 60 * 1000 },
  "24h": { label: "Last 24 hours", ms: 24 * 60 * 60 * 1000 },
  "7d": { label: "Last 7 days", ms: 7 * 24 * 60 * 60 * 1000 },
  "30d": { label: "Last 30 days", ms: 30 * 24 * 60 * 60 * 1000 },
} as const;

type UsageRange = keyof typeof RANGES;

type MergedAgent = {
  slug: string | null;
  name: string;
  ownerUserId: string | null;
  ownerResolved: boolean;
  isCodex: boolean;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCost: number | null;
  costUnit: string | null;
};

/**
 * Runtime IDs are agent slugs. Resolve each ID to its current display name,
 * owner and model lane without ever joining on a display name.
 */
async function tenantAgentDirectory(tenantId: string) {
  const { data } = await supabaseAdmin()
    .from("agents")
    .select("name, slug, model, owner_user_id")
    .eq("tenant_id", tenantId)
    .eq("kind", "standard");
  return usageAgentDirectory(data ?? []);
}

export async function GET(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }

  const range = parseRange(request.nextUrl.searchParams.get("range"));
  const window = dateWindowForRange(range);
  // Archived days come from the rollups; the runtime is asked only for the
  // days it still holds (nothing at all when rollups cover the window).
  const daily = await loadDailyUsage(tenant.tenantId, window);
  const runtimeWindow = runtimeWindowAfter(window, daily.lastHotDay);
  const rollup = sumDailyUsage(daily.rows, window);

  // The agents-table lookup is best-effort decoration; the runtime read is the
  // response's whole content. An asleep runtime resolves as `{ asleep: true }`
  // with zeros (a deliberate degrade — retrying can't make a scaled-to-zero
  // box answer), but a real runtime failure fails the request: it's typically
  // the transient 502 window of a cold-starting container, and the client's
  // boot retry rides that out — a 200 with an empty agent list would read as
  // "no usage" and never be retried.
  const [runtimeRes, directoryRes, backgroundRes] = await Promise.allSettled([
    runtimeWindow ? getRuntimeTokenUsage(tenant.tenantId, runtimeWindow) : Promise.resolve(NO_RUNTIME_USAGE),
    tenantAgentDirectory(tenant.tenantId),
    loadBackgroundRunVolume(tenant.tenantId, window),
  ]);
  if (runtimeRes.status === "rejected") {
    const reason = runtimeRes.reason;
    return NextResponse.json(
      {
        error: "runtime metrics fetch failed",
        detail: reason instanceof Error ? reason.message : String(reason),
      },
      { status: 502, headers: NO_STORE },
    );
  }

  const runtime = runtimeRes.value;
  const directory =
    directoryRes.status === "fulfilled"
      ? directoryRes.value
      : usageAgentDirectory([]);

  // Agents that ran in the window without any token history left (a store
  // lost before it was rolled up, or a run that died before its first model
  // call) still get a row, so their run counts have somewhere to land.
  const tokenAgents = mergeTokenUsage(runtime.agents, rollup);
  const withTokens = new Set(tokenAgents.map((a) => a.slug));
  const runOnlySlugs = new Set<string>();
  for (const slug of [
    ...rollup.filter((a) => a.runs > 0).map((a) => a.slug),
    ...(backgroundRes.status === "fulfilled" ? backgroundRes.value.agents.map((a) => a.slug) : []),
  ]) {
    if (slug && !withTokens.has(slug)) runOnlySlugs.add(slug);
  }
  const usageAgents = [
    ...tokenAgents,
    ...[...runOnlySlugs].map((slug) => ({
      slug,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCost: null,
      costUnit: null,
    })),
  ];
  const rollupTokens = rollup.reduce((sum, a) => sum + a.inputTokens + a.outputTokens, 0);

  const agents: MergedAgent[] = usageAgents
    .map((a) => ({
      name: (a.slug && directory.get(a.slug)?.name) || a.slug || "Unattributed usage",
      slug: a.slug,
      ownerUserId: a.slug ? directory.get(a.slug)?.ownerUserId ?? null : null,
      ownerResolved: a.slug !== null && directory.has(a.slug),
      // The agent's configured model, a current attribute like its owner. The
      // token metrics carry a `model` per row too, but under the provider's
      // names (`gpt-6-1-sol`), without the lane, and the daily rollups behind
      // archived days keep none, so they can't name it for every range.
      model: a.slug ? directory.get(a.slug)?.model ?? null : null,
      isCodex: a.slug ? directory.get(a.slug)?.isCodex ?? false : false,
      inputTokens: a.inputTokens,
      outputTokens: a.outputTokens,
      totalTokens: a.totalTokens,
      estimatedCost: a.estimatedCost,
      costUnit: a.costUnit,
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens || a.name.localeCompare(b.name));

  const codexTotalTokens = agents
    .filter((a) => a.isCodex)
    .reduce((sum, a) => sum + a.totalTokens, 0);

  return NextResponse.json(
    {
      range,
      rangeLabel: RANGES[range].label,
      start: window.start,
      end: window.end,
      grandTotalTokens: runtime.totalTokens + rollupTokens,
      codexTotalTokens,
      runtime: {
        asleep: runtime.asleep,
        totalTokens: runtime.totalTokens,
        estimatedCost: runtime.estimatedCost,
        costUnit: runtime.costUnit,
      },
      agents,
      updatedAt: new Date().toISOString(),
    },
    { headers: NO_STORE },
  );
}

const NO_RUNTIME_USAGE: RuntimeTokenUsage = {
  asleep: false,
  totalTokens: 0,
  estimatedCost: null,
  costUnit: null,
  agents: [],
};

function parseRange(input: string | null): UsageRange {
  return input === "1h" || input === "7d" || input === "30d" ? input : "24h";
}

function dateWindowForRange(range: UsageRange): DateWindow {
  const end = new Date();
  const start = new Date(end.getTime() - RANGES[range].ms);
  return { start: start.toISOString(), end: end.toISOString() };
}
