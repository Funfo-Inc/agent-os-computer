import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { archiveRange } from "@/lib/observability/archive-query";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Bounds of the tenant's span archive (manifest-only — no runtime touch, so
 * this never wakes anything). The Archive date picker uses it for its limits
 * and to decide whether the Archive tab has anything to offer at all.
 */
export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  if (tenant.role !== "owner" && tenant.role !== "admin") {
    return NextResponse.json(
      { error: "only an agent computer owner or admin can view audit traces" },
      { status: 403, headers: NO_STORE },
    );
  }
  try {
    const range = await archiveRange(tenant.tenantId);
    return NextResponse.json(range, { headers: NO_STORE });
  } catch (error) {
    return NextResponse.json(
      {
        error: "archive range fetch failed",
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 502, headers: NO_STORE },
    );
  }
}
