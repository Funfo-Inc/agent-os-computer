import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { collectDescendantIds, getObject } from "@/lib/drive/objects";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = { params: Promise<{ objectId: string }> };

/**
 * POST /api/drive/objects/[objectId]/trash
 *
 * Soft-delete the object and (for folders) all descendants by stamping
 * `trashed_at = now()`. R2 objects are kept until permanent delete so
 * Restore is fast and side-effect-free.
 */
export async function POST(_: NextRequest, { params }: Params) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const { objectId } = await params;
  const row = await getObject(tenant.tenantId, tenant.userId, objectId);
  if (!row) {
    return NextResponse.json(
      { error: "object not found" },
      { status: 404, headers: NO_STORE },
    );
  }
  if (row.trashed_at !== null) {
    return NextResponse.json({ ok: true, count: 0 }, { headers: NO_STORE });
  }

  const ids =
    row.kind === "folder"
      ? await collectDescendantIds(tenant.tenantId, tenant.userId, row.id, true)
      : [row.id];

  const stamp = new Date().toISOString();
  const { error, count } = await supabaseAdmin()
    .from("drive_objects")
    .update({ trashed_at: stamp }, { count: "exact" })
    .eq("tenant_id", tenant.tenantId)
    .eq("owner_user_id", tenant.userId)
    .in("id", ids)
    .is("trashed_at", null);
  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_STORE },
    );
  }

  return NextResponse.json({ ok: true, count: count ?? 0 }, { headers: NO_STORE });
}
