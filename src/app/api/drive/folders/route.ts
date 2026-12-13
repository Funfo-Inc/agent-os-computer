import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { DRIVE_OBJECT_COLUMNS, assertParent, validateFilename } from "@/lib/drive/objects";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { DriveObjectRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/drive/folders
 *   body: { name: string, parentId?: string | null }
 *
 * Creates a `kind='folder'` row. Folders carry no R2 object; the storage
 * invariant in the migration enforces null `r2_*` / `size_bytes`.
 */
export async function POST(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    name?: unknown;
    parentId?: unknown;
  } | null;
  if (!body) {
    return NextResponse.json(
      { error: "invalid JSON body" },
      { status: 400, headers: NO_STORE },
    );
  }

  const name = validateFilename(body.name);
  if (!name.ok) {
    return NextResponse.json({ error: name.error }, { status: 400, headers: NO_STORE });
  }

  const parentId =
    body.parentId === null || body.parentId === undefined
      ? null
      : typeof body.parentId === "string"
        ? body.parentId
        : null;

  const parentCheck = await assertParent(tenant.tenantId, tenant.userId, parentId);
  if (!parentCheck.ok) {
    return NextResponse.json(
      { error: parentCheck.error },
      { status: parentCheck.status, headers: NO_STORE },
    );
  }

  const { data, error } = await supabaseAdmin()
    .from("drive_objects")
    .insert({
      tenant_id: tenant.tenantId,
      parent_id: parentId,
      kind: "folder",
      filename: name.value,
      owner_user_id: tenant.userId,
      origin: "user_upload",
      visibility: "tenant",
      status: "ready",
    })
    .select(DRIVE_OBJECT_COLUMNS)
    .single<DriveObjectRow>();

  if (error) {
    // 23505 = unique_violation (sibling-name index)
    if (error.code === "23505") {
      return NextResponse.json(
        { error: "a sibling with this name already exists" },
        { status: 409, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_STORE },
    );
  }

  return NextResponse.json({ object: data }, { status: 201, headers: NO_STORE });
}
