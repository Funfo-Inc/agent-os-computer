import { NextResponse, type NextRequest } from "next/server";

import {
  isRuntimeRequestAuthorized,
  presentedRuntimeSecret,
} from "@/lib/api/runtime-route-auth";
import { reconcileDiscussionRunById } from "@/lib/discussion/run-registry";
import {
  isRuntimeCrashError,
  notifyRunInterrupted,
} from "@/lib/inbox/run-interrupted";
import { supabaseAdmin } from "@/lib/supabase/server";
import { reconcileTaskTicketRunById } from "@/lib/tasks/background-run-reconcile";
import { reconcileOnboardingWorkbookByRunId } from "@/lib/onboarding/workbook";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 120;

const NO_STORE = { "Cache-Control": "no-store" } as const;

const RUNTIME_STATUSES = new Set([
  "queued",
  "running",
  "waiting_approval",
  "succeeded",
  "failed",
  "cancelled",
  "timeout",
]);

const TERMINAL_STATUSES = new Set([
  "succeeded",
  "failed",
  "cancelled",
  "timeout",
]);

type RuntimeRunSummary = {
  controlRunId?: unknown;
  runtimeRunId?: unknown;
  status?: unknown;
  updatedAt?: unknown;
  finishedAt?: unknown;
  startedAt?: unknown;
  lastError?: unknown;
};

/**
 * Sweeper endpoint invoked by the tenant runtime every few minutes
 * (`startBackgroundRunSweeper` in `apps/mastra-runtime/src/background-runs.ts`).
 * The runtime owns the canonical run record on disk; this route mirrors its
 * status onto `background_agent_runs` so headless paths (cron, agent
 * delegation) without a connected chat client also converge.
 *
 * Resolve each durable run's tenant, then verify that tenant's gateway
 * secret before touching its row. The runtime payload cannot choose another
 * tenant or pair one control id with a different runtime id.
 */
export async function POST(request: NextRequest): Promise<Response> {
  if (!presentedRuntimeSecret(request)) {
    return NextResponse.json(
      { error: "unauthorized" },
      { status: 401, headers: NO_STORE },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    runs?: unknown;
  } | null;
  if (!body || !Array.isArray(body.runs) || body.runs.length > 200) {
    return NextResponse.json(
      { error: "runs is required" },
      { status: 400, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();
  let updated = 0;
  let skipped = 0;
  let unauthorized = 0;
  const authorizedTenants = new Map<string, boolean>();
  for (const item of body.runs as RuntimeRunSummary[]) {
    if (!item || typeof item !== "object") {
      skipped += 1;
      continue;
    }
    const controlRunId = stringValue(item.controlRunId);
    const runtimeRunId = stringValue(item.runtimeRunId);
    const status = stringValue(item.status);
    if (!status || !RUNTIME_STATUSES.has(status)) {
      skipped += 1;
      continue;
    }
    if (!controlRunId && !runtimeRunId) {
      skipped += 1;
      continue;
    }

    const candidate = await admin
      .from("background_agent_runs")
      .select("id, tenant_id, runtime_run_id, status")
      .eq(
        controlRunId ? "id" : "runtime_run_id",
        (controlRunId ?? runtimeRunId)!,
      )
      .maybeSingle();
    const run = candidate.data;
    if (
      candidate.error ||
      !run ||
      (runtimeRunId && run.runtime_run_id !== runtimeRunId)
    ) {
      skipped += 1;
      continue;
    }
    let authorized = authorizedTenants.get(run.tenant_id);
    if (authorized === undefined) {
      authorized = await isRuntimeRequestAuthorized(request, run.tenant_id);
      authorizedTenants.set(run.tenant_id, authorized);
    }
    if (!authorized) {
      skipped += 1;
      unauthorized += 1;
      continue;
    }
    // A delayed running callback must not erase a previously mirrored terminal
    // result (which may already have published its verified workbook).
    if (TERMINAL_STATUSES.has(run.status) && !TERMINAL_STATUSES.has(status)) {
      skipped += 1;
      continue;
    }

    // Only patch the columns we actually own from the runtime's perspective.
    // `created_at`, `tenant_id`, `agent_id`, etc. were set at enqueue time
    // and the runtime cannot reasonably re-derive them.
    const patch: {
      status: string;
      updated_at: string;
      started_at?: string;
      completed_at?: string;
      last_error?: string | null;
    } = {
      status,
      updated_at: stringValue(item.updatedAt) ?? new Date().toISOString(),
    };
    const startedAt = stringValue(item.startedAt);
    if (startedAt) patch.started_at = startedAt;
    if (
      status === "succeeded" ||
      status === "failed" ||
      status === "cancelled" ||
      status === "timeout"
    ) {
      patch.completed_at =
        stringValue(item.finishedAt) ?? new Date().toISOString();
    }
    const lastError = stringValue(item.lastError);
    if (lastError) patch.last_error = lastError;
    else if (status === "succeeded") patch.last_error = null;

    const { error } = await admin
      .from("background_agent_runs")
      .update(patch)
      .eq("id", run.id)
      .eq("tenant_id", run.tenant_id);
    if (error) {
      skipped += 1;
      continue;
    }
    // A run the agent computer killed by restarting under it wrote nothing to
    // the thread, so a sweep like this is the only place the operator can learn
    // the turn is gone. Idempotency is the partial unique index on
    // (tenant_id, user_id, payload->>'runId'), not this call site — the sweeper
    // re-sends the same terminal run for as long as its one-hour lookback.
    if (status === "failed" && isRuntimeCrashError(lastError)) {
      const { data: run } = await admin
        .from("background_agent_runs")
        .select(
          "id, tenant_id, owner_user_id, created_by, agent_id, session_id, task_ticket_id",
        )
        .eq(
          controlRunId ? "id" : "runtime_run_id",
          (controlRunId ?? runtimeRunId) as string,
        )
        .maybeSingle();
      if (run) await notifyRunInterrupted(admin, run);
    }
    if (TERMINAL_STATUSES.has(status)) {
      const resolvedRunId = run.id;
      await reconcileTaskTicketRunById(admin, resolvedRunId);
      await reconcileDiscussionRunById(admin, resolvedRunId);
      await reconcileOnboardingWorkbookByRunId({
        tenantId: run.tenant_id,
        runId: resolvedRunId,
      });
    }
    updated += 1;
  }

  if (updated === 0 && unauthorized > 0) {
    return NextResponse.json(
      { error: "unauthorized" },
      { status: 401, headers: NO_STORE },
    );
  }

  return NextResponse.json(
    { ok: true, updated, skipped },
    { headers: NO_STORE },
  );
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}
