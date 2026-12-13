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
 * POST /api/drive/objects/[objectId]/restore
 *
 * Clear `trashed_at` for the object and its descendants. If the original
 * parent is missing or still trashed we restore the row to the tenant root
 * so it doesn't dangle off a deleted folder.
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
  if (row.trashed_at === null) {
    return NextResponse.json({ ok: true, count: 0 }, { headers: NO_STORE });
  }

  const admin = supabaseAdmin();

  // If the original parent is gone or trashed, snap this row back to root
  // so it has somewhere to live. Descendants stay attached to the row.
  let parentReassign: string | null | undefined;
  if (row.parent_id !== null) {
    const parent = await getObject(tenant.tenantId, tenant.userId, row.parent_id);
    if (!parent || parent.trashed_at !== null) {
      parentReassign = null;
    }
  }

  if (parentReassign !== undefined) {
    const { error: reassignError } = await admin
      .from("drive_objects")
      .update({ parent_id: parentReassign })
      .eq("tenant_id", tenant.tenantId)
      .eq("owner_user_id", tenant.userId)
      .eq("id", row.id);
    if (reassignError) {
      if (reassignError.code === "23505") {
        return NextResponse.json(
          {
            error:
              "an object with this name already exists at the root; rename before restoring",
          },
          { status: 409, headers: NO_STORE },
        );
      }
      return NextResponse.json(
        { error: reassignError.message },
        { status: 500, headers: NO_STORE },
      );
    }
  }

  const ids =
    row.kind === "folder"
      ? await collectDescendantIds(tenant.tenantId, tenant.userId, row.id, true)
      : [row.id];

  const { error, count } = await admin
    .from("drive_objects")
    .update({ trashed_at: null }, { count: "exact" })
    .eq("tenant_id", tenant.tenantId)
    .eq("owner_user_id", tenant.userId)
    .in("id", ids)
    .not("trashed_at", "is", null);
  if (error) {
    if (error.code === "23505") {
      return NextResponse.json(
        {
          error:
            "name conflict on restore — a sibling with the same name already exists",
        },
        { status: 409, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_STORE },
    );
  }

  return NextResponse.json({ ok: true, count: count ?? 0 }, { headers: NO_STORE });
}
