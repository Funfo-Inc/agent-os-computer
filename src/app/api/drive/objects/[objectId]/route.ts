import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import {
  DRIVE_OBJECT_COLUMNS,
  assertParent,
  collectDescendantIds,
  getObject,
  getReadableObject,
  validateFilename,
  wouldCreateCycle,
} from "@/lib/drive/objects";
import { deleteObject as r2Delete } from "@/lib/r2/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { DriveObjectRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = { params: Promise<{ objectId: string }> };

/** Metadata for the same ACL-checked object used by download and preview. */
export async function GET(_: NextRequest, { params }: Params) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const { objectId } = await params;
  const object = await getReadableObject(tenant.tenantId, tenant.userId, objectId);
  if (!object || object.trashed_at) {
    return NextResponse.json({ error: "object not found" }, { status: 404, headers: NO_STORE });
  }
  return NextResponse.json({ object }, { headers: NO_STORE });
}

/**
 * PATCH /api/drive/objects/[objectId]
 *   body: { filename?: string, parentId?: string | null }
 *
 * Rename and/or move. Folders can be moved anywhere as long as it doesn't
 * create a cycle. Sibling-name uniqueness is enforced by the partial unique
 * index in the migration.
 */
export async function PATCH(request: NextRequest, { params }: Params) {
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
    return NextResponse.json(
      { error: "object is in trash; restore before editing" },
      { status: 409, headers: NO_STORE },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    filename?: unknown;
    parentId?: unknown;
  } | null;
  if (!body) {
    return NextResponse.json(
      { error: "invalid JSON body" },
      { status: 400, headers: NO_STORE },
    );
  }

  const patch: { filename?: string; parent_id?: string | null } = {};

  if (body.filename !== undefined) {
    const name = validateFilename(body.filename);
    if (!name.ok) {
      return NextResponse.json({ error: name.error }, { status: 400, headers: NO_STORE });
    }
    patch.filename = name.value;
  }

  if (body.parentId !== undefined) {
    const newParentId =
      body.parentId === null
        ? null
        : typeof body.parentId === "string"
          ? body.parentId
          : null;
    const parentCheck = await assertParent(tenant.tenantId, tenant.userId, newParentId);
    if (!parentCheck.ok) {
      return NextResponse.json(
        { error: parentCheck.error },
        { status: parentCheck.status, headers: NO_STORE },
      );
    }
    if (row.kind === "folder") {
      const wouldCycle = await wouldCreateCycle(tenant.tenantId, tenant.userId, row.id, newParentId);
      if (wouldCycle) {
        return NextResponse.json(
          { error: "cannot move a folder into itself or one of its descendants" },
          { status: 400, headers: NO_STORE },
        );
      }
    }
    patch.parent_id = newParentId;
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ object: row }, { headers: NO_STORE });
  }

  const { data, error } = await supabaseAdmin()
    .from("drive_objects")
    .update(patch)
    .eq("tenant_id", tenant.tenantId)
    .eq("owner_user_id", tenant.userId)
    .eq("id", row.id)
    .select(DRIVE_OBJECT_COLUMNS)
    .single<DriveObjectRow>();
  if (error) {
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

  return NextResponse.json({ object: data }, { headers: NO_STORE });
}

/**
 * DELETE /api/drive/objects/[objectId]
 *
 * Permanent delete. For files this also removes the R2 object. For folders
 * we collect every descendant *file* first (R2 cleanup happens before the
 * row goes away), then issue a single DB delete that cascades via the
 * `parent_id` self-FK.
 *
 * R2 deletes are best-effort: the canonical state lives in the DB, and a
 * dangling R2 object is harmless and reclaimable later.
 */
export async function DELETE(_: NextRequest, { params }: Params) {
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

  // Build the list of R2 keys to clean up.
  let keysToDelete: string[] = [];
  if (row.kind === "file" && row.r2_key) {
    keysToDelete.push(row.r2_key);
  } else if (row.kind === "folder") {
    const descendantIds = await collectDescendantIds(tenant.tenantId, tenant.userId, row.id, false);
    if (descendantIds.length > 0) {
      const { data: files, error: filesError } = await supabaseAdmin()
        .from("drive_objects")
        .select("r2_key")
        .eq("tenant_id", tenant.tenantId)
        .eq("owner_user_id", tenant.userId)
        .in("id", descendantIds)
        .eq("kind", "file")
        .not("r2_key", "is", null);
      if (filesError) {
        return NextResponse.json(
          { error: filesError.message },
          { status: 500, headers: NO_STORE },
        );
      }
      keysToDelete = (files ?? [])
        .map((f) => f.r2_key as string | null)
        .filter((k): k is string => typeof k === "string");
    }
  }

  // Best-effort R2 cleanup before DB delete.
  for (const key of keysToDelete) {
    try {
      await r2Delete(key);
    } catch (err) {
      console.warn("[drive] R2 delete failed (continuing)", { key, err });
    }
  }

  const { error: dbError } = await supabaseAdmin()
    .from("drive_objects")
    .delete()
    .eq("tenant_id", tenant.tenantId)
    .eq("owner_user_id", tenant.userId)
    .eq("id", row.id);
  if (dbError) {
    return NextResponse.json(
      { error: dbError.message },
      { status: 500, headers: NO_STORE },
    );
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
