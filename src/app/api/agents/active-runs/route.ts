import { NextResponse } from "next/server";

import {
  type ActiveAgentStatus,
  mergeActiveAgents,
  runActivityStatus,
  runtimeActivityAsk,
  turnActivityStatus,
} from "@/lib/agents/active-agents";
import {
  ACTIVE_RUN_STATUSES,
  type ActiveRunRow,
  reconcileActiveRunsAgainstRuntime,
} from "@/lib/api/background-runs-reconcile";
import { currentTenant } from "@/lib/api/current-tenant";
import { LIVE_TURN_STATUSES } from "@/lib/feed/turns/types";
import { loadTenantRuntime, tenantRuntimeFetch } from "@/lib/runtime/client";
import { runtimeProviderCan } from "@/lib/runtime/driver-registry";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Ceiling on active rows we reconcile in one request. Each reconcile probe is a
 * runtime round-trip, so this bounds worst-case latency rather than result size:
 * the runtime's own concurrency cap tops out at 32 (`MAX_CAP` in
 * `lib/runtime/capacity.ts`), so in practice this is never reached — it exists
 * so a pile of orphaned rows can't turn one poll into hundreds of probes.
 */
const MAX_ROWS = 64;

/** Live turns read per poll; at most one per agent per conversation can be live. */
const MAX_TURNS = 200;

/** The agent computer's answer is a nicety; a slow one must not hold the poll. */
const RUNTIME_ACTIVITY_TIMEOUT_MS = 3_000;

/**
 * GET /api/agents/active-runs
 *
 * Which agents are busy right now: agent slug → the highest-priority status
 * across everything it is doing. Powers the live dot on the org chart's agent
 * cards and its running count.
 *
 * Three sources (lib/agents/active-agents.ts), because no single one sees
 * every turn:
 *
 *   - `background_agent_runs` — runs the control plane started. The cached
 *     `status` column can trail the runtime by up to 5 minutes
 *     (`BACKGROUND_RUN_SWEEPER_MS`), so rows go through
 *     {@link reconcileActiveRunsAgainstRuntime} first. Without that, a card
 *     would keep its dot for minutes after the agent actually stopped — worse
 *     than no dot, because a stale "working" reads as a hung agent.
 *   - `agent_turns` — `@agent` in groups, project discussions and tickets.
 *   - the agent computer (`/admin/agents/active`) — messaging-channel turns and
 *     `agent_run` teammates, which leave no row. Asked only when that costs no
 *     provider call ({@link runtimeActivityAsk}); an image older than 0.185.0
 *     answers 404 and contributes nothing.
 *
 * Response: `{ agents: { [slug]: "running" | "queued" | "waiting_approval" } }`.
 */
export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();
  const [runsResult, turnsResult, runtimeRecord] = await Promise.all([
    admin
      .from("background_agent_runs")
      .select(
        "id, tenant_id, session_id, runtime_run_id, status, created_at, updated_at, agents!inner ( slug )",
      )
      .eq("tenant_id", tenant.tenantId)
      .in("status", [...ACTIVE_RUN_STATUSES])
      .order("updated_at", { ascending: false })
      .limit(MAX_ROWS),
    admin
      .from("agent_turns")
      .select("agent_slug, status")
      .eq("tenant_id", tenant.tenantId)
      .in("status", [...LIVE_TURN_STATUSES])
      .limit(MAX_TURNS),
    loadTenantRuntime(tenant.tenantId).catch(() => null),
  ]);

  if (runsResult.error) {
    return NextResponse.json(
      { error: runsResult.error.message },
      { status: 500, headers: NO_STORE },
    );
  }
  // Turns are additive: a failed read loses their dots, not the whole answer.
  if (turnsResult.error) {
    console.warn("[active-runs] agent_turns read failed:", turnsResult.error.message);
  }

  // Keep each row's slug alongside it: `reconcileActiveRunsAgainstRuntime`
  // takes/returns `ActiveRunRow`, which has no slug field, so we index by the
  // row id rather than widening that shared type for one caller.
  const slugById = new Map<string, string>();
  const rows: ActiveRunRow[] = [];
  for (const row of runsResult.data ?? []) {
    const agent = Array.isArray(row.agents) ? row.agents[0] : row.agents;
    const slug = agent?.slug;
    // `agent_id` is nullable (it's `on delete set null`), and the inner join
    // already drops those rows — this narrows the type for TypeScript.
    if (!slug) continue;
    slugById.set(row.id, slug);
    rows.push({
      id: row.id,
      tenant_id: row.tenant_id,
      session_id: row.session_id,
      runtime_run_id: row.runtime_run_id,
      status: row.status,
      created_at: row.created_at,
      updated_at: row.updated_at,
    });
  }

  const turns: [string, ActiveAgentStatus][] = [];
  for (const row of turnsResult.data ?? []) {
    const status = turnActivityStatus(row.status);
    if (status) turns.push([row.agent_slug, status]);
  }

  // An always-on box is asked alongside the run check; an auto-sleep one only
  // after it, and only if something already shows it awake.
  const ask = runtimeActivityAsk(runtimeRecord && {
    canSleep: runtimeProviderCan(runtimeRecord.provider, "sleep"),
    autoSleepEnabled: runtimeRecord.autoSleepEnabled,
  });
  const early = ask === "always" ? runtimeBusyAgents(tenant.tenantId) : null;
  const reconciled = await reconcileActiveRunsAgainstRuntime(rows);
  const knownBusy =
    reconciled.length > 0 || turns.some(([, status]) => status === "running");
  const fromRuntime = await (early ??
    (ask === "if-busy" && knownBusy ? runtimeBusyAgents(tenant.tenantId) : []));

  const runs: [string, ActiveAgentStatus][] = [];
  for (const row of reconciled) {
    const slug = slugById.get(row.id);
    const status = runActivityStatus(row.status);
    if (slug && status) runs.push([slug, status]);
  }

  const agents = mergeActiveAgents([
    ...runs,
    ...turns,
    ...fromRuntime.map((slug) => [slug, "running"] as const),
  ]);

  return NextResponse.json({ agents }, { headers: NO_STORE });
}

/**
 * Slugs the agent computer reports mid-turn (`GET /admin/agents/active`).
 * Empty on anything short of a clean answer — asleep, unreachable, slow, or an
 * image that predates the route (404) — because these dots only add to what
 * the rows already show.
 */
async function runtimeBusyAgents(tenantId: string): Promise<string[]> {
  try {
    const { response } = await tenantRuntimeFetch(tenantId, "/admin/agents/active", {
      passive: true,
      signal: AbortSignal.timeout(RUNTIME_ACTIVITY_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return [];
    }
    const body = (await response.json().catch(() => null)) as { agents?: unknown } | null;
    return Array.isArray(body?.agents)
      ? body.agents.filter((slug): slug is string => typeof slug === "string")
      : [];
  } catch {
    return [];
  }
}
