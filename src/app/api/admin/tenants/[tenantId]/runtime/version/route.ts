import { NextResponse } from "next/server";

import { getLatestRuntimeImage } from "@/lib/api/runtime-images";
import { runtimeImageUpdateAvailable } from "@/lib/api/runtime-images-shared";
import {
  NO_STORE_HEADERS,
  jsonError,
  requireTenantRuntime,
} from "@/lib/api/tenant-route-guard";
import {
  DISPLAY_STATUS_MAX_AGE_MS,
  loadTenantRuntime,
  probeRuntimeStatus,
} from "@/lib/runtime/client";
import { countActiveRuntimeWork, probeRuntimeActiveRuns } from "@/lib/runtime/idle";
import { runtimeReleaseNotesFor } from "@/lib/runtime/release-notes";
import type { ActiveWork } from "@/lib/runtime/update-guard";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantRuntime(tenantId, "member");
  if (!guard.ok) return guard.response;

  const { data: runtimeRow, error } = await supabaseAdmin()
    .from("workspace_runtimes")
    .select(
      "tenant_id, status, runtime_image_ref, runtime_image_digest, runtime_image_deployed_at, runtime_update_status, runtime_update_started_at, runtime_update_finished_at, runtime_update_error",
    )
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) return jsonError(error.message, 500);
  if (!runtimeRow) return jsonError("agent computer is not provisioned", 409);

  // Prefer the image the service is actually running (provider truth) and fall
  // back to the last-stamped ref if the provider is unreachable.
  let liveImageRef: string | null = null;
  let serving = false;
  let record: Awaited<ReturnType<typeof loadTenantRuntime>> | null = null;
  try {
    record = await loadTenantRuntime(tenantId);
    // Display read: the update route re-reads fresh before it acts.
    const status = await probeRuntimeStatus(record, { maxAgeMs: DISPLAY_STATUS_MAX_AGE_MS });
    liveImageRef = status.imageRef;
    serving = typeof status.instances === "number" && status.instances > 0;
  } catch {
    liveImageRef = null;
  }
  const currentImageRef = liveImageRef ?? runtimeRow.runtime_image_ref ?? null;

  // What an update would end right now — the same two views the update route
  // gates on, so the number the person sees is the number the gate uses. The
  // box is asked only while it is serving: scaled to zero it has no runs, and
  // the probe would only burn its timeout.
  const [latest, counts, onBox] = await Promise.all([
    getLatestRuntimeImage(),
    countActiveRuntimeWork(tenantId),
    serving && record ? probeRuntimeActiveRuns(record) : Promise.resolve(null),
  ]);
  const activeWork: ActiveWork = { ...counts, onBox: onBox?.active ?? null };
  // An unregistered canary may be newer than the fleet's registered target.
  const updateAvailable = runtimeImageUpdateAvailable(currentImageRef, latest?.image_ref);

  return NextResponse.json(
    {
      current: { ...runtimeRow, image_ref: currentImageRef },
      latest,
      updateAvailable,
      releaseNotes: runtimeReleaseNotesFor(currentImageRef, latest?.image_ref ?? null),
      activeWork,
    },
    { headers: NO_STORE_HEADERS },
  );
}
