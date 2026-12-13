import { NextResponse } from "next/server";

import {
  ACTIVE_RUN_STATUSES,
  reconcileActiveRunsAgainstRuntime,
  type ActiveRunRow,
} from "@/lib/api/background-runs-reconcile";
import {
  NO_STORE_HEADERS,
  jsonError,
  requireTenantRuntime,
} from "@/lib/api/tenant-route-guard";
import { isRuntimeProviderBusy, restartTenantRuntime } from "@/lib/runtime/client";
import { runtimeProviderCan } from "@/lib/runtime/driver-registry";
import { PROVIDER_BUSY_CHANGE_ERROR } from "@/lib/runtime/provider-busy";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Scale 0→1 + image boot + health: the same cold-start budget as a wake.
export const maxDuration = 300;

/**
 * Restart the workspace's agent computer (owner/admin).
 *
 * The escape hatch for a run the agent computer cannot end on its own. Before
 * this existed, a browser tool call wedged behind a native print dialog held a
 * chat thread's run lock for 40 minutes — Stop marked the control-plane row
 * cancelled but the runtime kept running, and every later message on that
 * thread died in the queue. A restart is blunt (every run on the box ends) but
 * it is the one recovery that needs nothing from the stuck process: boot fails
 * every run that was in flight (`recoverOrphanedRuns`), and this route then
 * mirrors those rows through the normal reconcile so the chat UI stops showing
 * them as live instead of waiting for the five-minute sweeper.
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantRuntime(tenantId, "admin");
  if (!guard.ok) return guard.response;

  const admin = supabaseAdmin();
  const { data: runtimeRow, error } = await admin
    .from("workspace_runtimes")
    .select("status, runtime_provider")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) return jsonError(error.message, 500);
  if (!runtimeRow) return jsonError("agent computer is not provisioned", 409);
  if (runtimeRow.status !== "active") {
    return jsonError(`agent computer is not active (status=${runtimeRow.status})`, 409);
  }
  if (!runtimeProviderCan(runtimeRow.runtime_provider, "restart")) {
    return jsonError(
      `this agent computer is not restarted from here (provider=${runtimeRow.runtime_provider})`,
      409,
    );
  }

  try {
    await restartTenantRuntime(tenantId);
  } catch (err) {
    // Refused at the first call: the machine was never stopped.
    if (isRuntimeProviderBusy(err)) return jsonError(PROVIDER_BUSY_CHANGE_ERROR, 503);
    return jsonError(err instanceof Error ? err.message : String(err), 502);
  }

  // Close the control-plane rows for the runs the restart ended. The runtime
  // stays the source of truth: reconcile only flips rows the fresh boot
  // itself reports terminal, so nothing is hand-edited here.
  const { data: live } = await admin
    .from("background_agent_runs")
    .select("id, tenant_id, session_id, runtime_run_id, status, created_at, updated_at")
    .eq("tenant_id", tenantId)
    .in("status", [...ACTIVE_RUN_STATUSES]);
  const liveRows = (live ?? []) as ActiveRunRow[];
  let closedRuns = 0;
  if (liveRows.length > 0) {
    const stillActive = await reconcileActiveRunsAgainstRuntime(liveRows).catch(() => liveRows);
    closedRuns = liveRows.length - stillActive.length;
  }

  return NextResponse.json({ ok: true, closedRuns }, { headers: NO_STORE_HEADERS });
}
