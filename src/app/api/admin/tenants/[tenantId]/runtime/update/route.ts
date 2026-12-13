import { NextResponse } from "next/server";

import {
  getLatestRuntimeImage,
  imageRowToInput,
  markWorkspaceRuntimeImageDeployed,
} from "@/lib/api/runtime-images";
import { imageRefsMatch, isRuntimeImageDowngrade } from "@/lib/api/runtime-images-shared";
import {
  NO_STORE_HEADERS,
  jsonError,
  requireTenantRuntime,
} from "@/lib/api/tenant-route-guard";
import {
  isRuntimeProviderBusy,
  loadTenantRuntime,
  probeRuntimeStatus,
  redeployRuntimeToImage,
} from "@/lib/runtime/client";
import { runtimeProviderCan } from "@/lib/runtime/driver-registry";
import { countActiveRuntimeWork, probeRuntimeActiveRuns } from "@/lib/runtime/idle";
import { PROVIDER_BUSY_CHANGE_ERROR } from "@/lib/runtime/provider-busy";
import { shouldBlockUpdate, type ActiveWork } from "@/lib/runtime/update-guard";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 800;

export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantRuntime(tenantId, "admin");
  if (!guard.ok) return guard.response;
  // `force: true` is the person saying "I know it ends those runs" — the
  // dialog's second click, or an operator restarting a wedged box. The
  // historical client sent no body at all; that still means "not forced".
  const body = (await request.json().catch(() => null)) as { force?: unknown } | null;
  const force = body?.force === true;

  const admin = supabaseAdmin();
  const { data: runtimeRow, error } = await admin
    .from("workspace_runtimes")
    .select(
      "tenant_id, status, runtime_provider, runtime_image_ref, runtime_update_status, runtime_update_finished_at, runtime_update_error",
    )
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) return jsonError(error.message, 500);
  if (!runtimeRow) return jsonError("agent computer is not provisioned", 409);
  if (runtimeRow.status !== "active") {
    return jsonError(`runtime is not active (status=${runtimeRow.status})`, 409);
  }
  if (!runtimeProviderCan(runtimeRow.runtime_provider, "update")) {
    return jsonError(
      `this agent computer is not updated from here (provider=${runtimeRow.runtime_provider})`,
      409,
    );
  }

  const latest = await getLatestRuntimeImage();
  if (!latest) return jsonError("no latest agent computer image is registered", 409);

  const record = await loadTenantRuntime(tenantId);

  // Skip if the service is already running the latest image. Use the LIVE image
  // (host-insensitive) rather than the stamped ref so the decision matches the
  // version panel's "update available" signal and tolerates out-of-band changes.
  let liveStatus: Awaited<ReturnType<typeof probeRuntimeStatus>> | null = null;
  try {
    liveStatus = await probeRuntimeStatus(record);
  } catch (err) {
    // A spent provider budget refuses the redeploy below too — answer now,
    // before the row is stamped "running" and then "failed" for a no-op.
    if (isRuntimeProviderBusy(err)) return jsonError(PROVIDER_BUSY_CHANGE_ERROR, 503);
  }
  const liveImageRef = liveStatus?.imageRef ?? null;
  if (imageRefsMatch(liveImageRef ?? runtimeRow.runtime_image_ref, latest.image_ref)) {
    // Self-heal a stale `failed` stamp: the service IS on latest (refs match), so
    // a prior "failed" was a false failure — e.g. the pre-idle-guard update that
    // repointed the image then timed out waiting on /health for a sleeping pod,
    // which still booted the new image on next wake. Reconcile the row to success
    // and clear the error instead of leaving the user stranded on a dead-end
    // "Retry" (the image is already current; there is nothing to redeploy).
    if (runtimeRow.runtime_update_status === "failed") {
      await markWorkspaceRuntimeImageDeployed({ tenantId, image: imageRowToInput(latest) });
      return NextResponse.json(
        { ok: true, skipped: true, reconciled: true, latest },
        { headers: NO_STORE_HEADERS },
      );
    }
    return NextResponse.json(
      { ok: true, skipped: true, current: runtimeRow, latest },
      { headers: NO_STORE_HEADERS },
    );
  }

  // Recheck on the server: a stale dialog or force=true must not downgrade
  // a canary that is ahead of the registered fleet release. Explicit operator
  // rollbacks still use redeployRuntimeToImage directly.
  if (isRuntimeImageDowngrade(liveImageRef ?? runtimeRow.runtime_image_ref, latest.image_ref)) {
    return jsonError("This agent computer is already running a newer version than the available update.", 409);
  }

  // A restart ends every run on the box. The auto-rollout refuses a busy
  // tenant outright (image-rollout.ts); a person gets the same refusal with
  // the numbers, and the choice to override it. Checked here, server-side,
  // because the panel's count can be a poll behind: a click on a stale "idle"
  // must not kill a run that started two seconds ago. Only a SERVING box has
  // runs to lose — scaled to zero, the redeploy is config-only and ends nothing.
  const serving = typeof liveStatus?.instances === "number" && liveStatus.instances > 0;
  if (serving) {
    const [counts, onBox] = await Promise.all([
      countActiveRuntimeWork(tenantId),
      probeRuntimeActiveRuns(record),
    ]);
    const activeWork: ActiveWork = { ...counts, onBox: onBox.active };
    if (shouldBlockUpdate(activeWork, force)) {
      return NextResponse.json(
        {
          error: "the agent computer has runs in progress — wait for them, or update anyway",
          blocked: true,
          activeWork,
        },
        { status: 409, headers: NO_STORE_HEADERS },
      );
    }
  }

  const startedAt = new Date().toISOString();
  await admin
    .from("workspace_runtimes")
    .update({
      runtime_update_status: "running",
      runtime_update_started_at: startedAt,
      runtime_update_finished_at: null,
      runtime_update_error: null,
      updated_at: startedAt,
    })
    .eq("tenant_id", tenantId);

  try {
    await redeployRuntimeToImage(record, latest.image_ref);
    await markWorkspaceRuntimeImageDeployed({
      tenantId,
      image: imageRowToInput(latest),
    });
    return NextResponse.json(
      { ok: true, skipped: false, latest },
      { headers: NO_STORE_HEADERS },
    );
  } catch (err) {
    if (isRuntimeProviderBusy(err)) {
      // The image swap itself was refused (the health wait after it makes no
      // provider calls), so nothing changed: put the row back as it was.
      await admin
        .from("workspace_runtimes")
        .update({
          runtime_update_status: runtimeRow.runtime_update_status,
          runtime_update_finished_at: runtimeRow.runtime_update_finished_at,
          runtime_update_error: runtimeRow.runtime_update_error,
          updated_at: new Date().toISOString(),
        })
        .eq("tenant_id", tenantId);
      return jsonError(PROVIDER_BUSY_CHANGE_ERROR, 503);
    }
    const message = err instanceof Error ? err.message : String(err);
    await admin
      .from("workspace_runtimes")
      .update({
        runtime_update_status: "failed",
        runtime_update_finished_at: new Date().toISOString(),
        runtime_update_error: message,
        updated_at: new Date().toISOString(),
      })
      .eq("tenant_id", tenantId);
    return jsonError(message, 502);
  }
}
