import { NextResponse, type NextRequest } from "next/server";

import {
  jsonError,
  NO_STORE_HEADERS,
  requireTenantMember,
} from "@/lib/api/tenant-route-guard";
import {
  assessCapacityPressure,
  CAPACITY_WINDOW_DAYS,
  type CapacityPressure,
} from "@/lib/runtime/capacity";
import {
  DISPLAY_STATUS_MAX_AGE_MS,
  getTenantRuntimeSize,
  isRuntimeProviderBusy,
  loadTenantRuntime,
  resizeTenantRuntime,
} from "@/lib/runtime/client";
import { runtimeProviderCan, runtimeSizeDefaults } from "@/lib/runtime/driver-registry";
import { PROVIDER_BUSY_READ_ERROR } from "@/lib/runtime/provider-busy";
import {
  DRIVE_STORAGE_OPTIONS_GB,
  RUNTIME_PLANS,
  RUNTIME_STORAGE_OPTIONS_GB,
  RUNTIME_STORAGE_USD_PER_GB_MONTH,
  runtimePlanById,
  type RuntimePlan,
} from "@/lib/runtime/plans";
import { supabaseAdmin } from "@/lib/supabase/server";
import { loadCloudStorage } from "@/lib/storage/cloud-usage";
import { minimumCloudStorageCapGb } from "@/lib/storage/cloud-usage-core";

/**
 * Runtime sizing (Settings → Runtime → "Agent computer size").
 *
 *   GET  → current compute plan + volume size, plus the plan ladder and the
 *          storage options the UI renders. `supported: false` (still 200) for
 *          workspaces whose runtime can't be resized (absent, legacy provider)
 *          so the card can simply hide itself. Always includes `drive`
 *          (soft R2 quota + live usage) — Drive exists regardless of runtime.
 *          Also carries `pressure`: evidence that agent runs have been QUEUING
 *          against this plan's concurrency cap, so the card can say so where
 *          the fix already lives (see `@/lib/runtime/capacity`). Usually null.
 *   POST → apply `{ planId?, volumeGb?, driveCapGb? }`. Owner-only. A plan
 *          change on a running runtime is a brief restart (Recreate rollout;
 *          the volume re-attaches, data survives); a volume change is online
 *          and can only GROW — block storage can't shrink. The Drive cap is a
 *          soft quota: shrink or grow anytime, never below current usage.
 *
 * Provider plan ids never reach the user-facing copy — the UI shows vCPU/RAM.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// A plan change health-waits a Recreate rollout (up to 10 min on a cold pull).
export const maxDuration = 800;

const CATALOG = {
  plans: RUNTIME_PLANS,
  storageOptionsGb: RUNTIME_STORAGE_OPTIONS_GB,
  storageUsdPerGbMonth: RUNTIME_STORAGE_USD_PER_GB_MONTH,
};

/** Most recent runs sampled for the capacity read (a settings page, not a report). */
const CAPACITY_ROW_LIMIT = 500;

/**
 * Evidence that this workspace has been running out of concurrent-run slots.
 *
 * Read entirely from the run mirror in Supabase — deliberately NOT by asking the
 * runtime. Boxes scale to zero, so polling one to ask "are you busy?" would wake
 * it, bill the tenant for the wake, and fight the idle sweep. The mirror already
 * records enqueue (`created_at`) and start (`started_at`), which is exactly the
 * wait we care about.
 *
 * Best-effort, like `loadDriveStorage`: a failure here returns null and the
 * sizing panel renders normally. An advisory banner must never be able to break
 * the page that resizes the runtime.
 */
async function loadCapacityPressure(
  tenantId: string,
  plan: RuntimePlan | null,
): Promise<CapacityPressure | null> {
  if (!plan) return null;
  const since = new Date(Date.now() - CAPACITY_WINDOW_DAYS * 86_400_000).toISOString();
  try {
    const { data, error } = await supabaseAdmin()
      .from("background_agent_runs")
      .select("created_at, started_at, completed_at")
      .eq("tenant_id", tenantId)
      .gte("created_at", since)
      // Newest first with a ceiling: a busy week is bounded work, and the
      // assessment only needs a representative sample of the recent window.
      .order("created_at", { ascending: false })
      .limit(CAPACITY_ROW_LIMIT);
    if (error || !data) return null;
    return assessCapacityPressure({
      runs: data.map((row) => ({
        createdAt: row.created_at,
        startedAt: row.started_at,
        completedAt: row.completed_at,
      })),
      plan,
    });
  } catch {
    return null;
  }
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId);
  if (!guard.ok) return guard.response;

  const record = await loadTenantRuntime(tenantId).catch(() => null);
  const drive = await loadCloudStorage(tenantId);
  if (!record || !runtimeProviderCan(record.provider, "resize") || record.status !== "active") {
    return NextResponse.json(
      { supported: false, drive, ...CATALOG },
      { headers: NO_STORE_HEADERS },
    );
  }

  try {
    // Display read: shares the page load's provider read with the other routes.
    const size = await getTenantRuntimeSize(tenantId, { maxAgeMs: DISPLAY_STATUS_MAX_AGE_MS });
    // null when the live plan isn't in our ladder (e.g. set out-of-band or a
    // feature tier like the headed-browser plan) — the UI then shows the
    // default-plan shape without claiming an exact match.
    const plan = runtimePlanById(size.deploymentPlan);
    return NextResponse.json(
      {
        supported: true,
        planId: size.deploymentPlan,
        plan,
        volumeGb: size.volumeGb ?? runtimeSizeDefaults()?.volumeGb ?? null,
        drive,
        pressure: await loadCapacityPressure(tenantId, plan),
        ...CATALOG,
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch (err) {
    if (isRuntimeProviderBusy(err)) return jsonError(PROVIDER_BUSY_READ_ERROR, 503);
    return jsonError(err instanceof Error ? err.message : String(err), 502);
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "owner");
  if (!guard.ok) return guard.response;

  const body = (await request.json().catch(() => null)) as {
    planId?: unknown;
    volumeGb?: unknown;
    driveCapGb?: unknown;
  } | null;
  const planId = typeof body?.planId === "string" ? body.planId.trim() : "";
  const volumeGb = typeof body?.volumeGb === "number" ? body.volumeGb : null;
  const driveCapGb = typeof body?.driveCapGb === "number" ? body.driveCapGb : null;
  if (!planId && volumeGb == null && driveCapGb == null) {
    return jsonError("nothing to change: provide planId, volumeGb, and/or driveCapGb", 400);
  }
  // Only ladder plans are settable from the UI — never an arbitrary provider
  // plan id from the client.
  if (planId && !runtimePlanById(planId)) {
    return jsonError("unknown plan", 400);
  }
  const maxGb = Math.max(...RUNTIME_STORAGE_OPTIONS_GB);
  if (volumeGb != null && (!Number.isInteger(volumeGb) || volumeGb < 1 || volumeGb > maxGb)) {
    return jsonError(`volumeGb must be an integer between 1 and ${maxGb}`, 400);
  }
  const maxDriveGb = Math.max(...DRIVE_STORAGE_OPTIONS_GB);
  if (
    driveCapGb != null &&
    (!Number.isInteger(driveCapGb) || driveCapGb < 1 || driveCapGb > maxDriveGb)
  ) {
    return jsonError(`driveCapGb must be an integer between 1 and ${maxDriveGb}`, 400);
  }

  // The cloud allowance is a soft cap on all tenant object storage, independent of the
  // runtime — apply it first so it works even for workspaces whose runtime
  // can't be resized. Shrinking is allowed, but never below current usage.
  let appliedDriveCapGb: number | null = null;
  if (driveCapGb != null) {
    const drive = await loadCloudStorage(tenantId);
    const usedGb = minimumCloudStorageCapGb(drive.usedBytes);
    if (usedGb === null) {
      return jsonError(
        "Cloud storage usage is temporarily unavailable. Try again before changing its allowance.",
        503,
      );
    }
    if (driveCapGb < usedGb) {
      return jsonError(
        `Cloud storage already uses ${usedGb} GB: pick an allowance of at least ${usedGb} GB or free space first`,
        400,
      );
    }
    const { error } = await supabaseAdmin()
      .from("tenants")
      .update({ drive_storage_cap_gb: driveCapGb })
      .eq("id", tenantId);
    if (error) return jsonError(error.message, 500);
    appliedDriveCapGb = driveCapGb;
  }

  const record = await loadTenantRuntime(tenantId).catch(() => null);
  const runtimeSizable =
    record !== null && runtimeProviderCan(record.provider, "resize") && record.status === "active";
  if (!planId && volumeGb == null) {
    // Drive-only change — done.
    return NextResponse.json(
      { ok: true, driveCapGb: appliedDriveCapGb },
      { headers: NO_STORE_HEADERS },
    );
  }
  if (!runtimeSizable) {
    return jsonError("runtime sizing is not available for this agent computer", 409);
  }

  try {
    // Enforce expand-only with a clear error instead of the provider layer's
    // silent no-op, so the UI can't appear to "apply" a shrink.
    if (volumeGb != null) {
      const current = await getTenantRuntimeSize(tenantId);
      if (current.volumeGb != null && volumeGb < current.volumeGb) {
        return jsonError(
          `local storage can only grow (current ${current.volumeGb} GB): pick a larger size`,
          400,
        );
      }
    }
    const size = await resizeTenantRuntime(tenantId, {
      ...(planId ? { deploymentPlan: planId } : {}),
      ...(volumeGb != null ? { volumeGb } : {}),
    });
    return NextResponse.json(
      {
        ok: true,
        planId: size.deploymentPlan,
        plan: runtimePlanById(size.deploymentPlan),
        volumeGb: size.volumeGb,
        driveCapGb: appliedDriveCapGb,
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : String(err), 502);
  }
}
