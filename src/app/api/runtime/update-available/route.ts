import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { getLatestRuntimeImage } from "@/lib/api/runtime-images";
import { imageRefsMatch } from "@/lib/api/runtime-images-shared";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * GET /api/runtime/update-available
 *
 * Backs the hint dot on the Settings rail icon: is there a newer agent computer
 * version than the one this agent computer was last deployed with? Two
 * database reads and nothing else — the shell asks on every load, so unlike
 * the Overview card's `/api/admin/tenants/:id/runtime/version` it never spends
 * the provider's team-wide hourly API budget or probes the box for active runs.
 * The stamped ref can trail the live one only after an out-of-band deploy, and
 * the Overview card corrects the dot when it loads.
 *
 * Owners and admins only: they are the ones who can press Update now.
 */
export async function GET(): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  if (tenant.role !== "owner" && tenant.role !== "admin") {
    return NextResponse.json({ error: "owner or admin only" }, { status: 403, headers: NO_STORE });
  }

  const [{ data: runtimeRow, error }, latest] = await Promise.all([
    supabaseAdmin()
      .from("workspace_runtimes")
      .select("runtime_image_ref, runtime_update_status")
      .eq("tenant_id", tenant.tenantId)
      .maybeSingle(),
    getLatestRuntimeImage(),
  ]);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }

  const currentRef = runtimeRow?.runtime_image_ref ?? null;
  // Not provisioned, or an update already rolling out: nothing to press.
  const updateAvailable = Boolean(
    runtimeRow &&
      latest &&
      runtimeRow.runtime_update_status !== "running" &&
      (!currentRef || !imageRefsMatch(currentRef, latest.image_ref)),
  );
  return NextResponse.json(
    { updateAvailable, latestVersion: latest?.version ?? null },
    { headers: NO_STORE },
  );
}
