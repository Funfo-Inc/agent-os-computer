import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import {
  DRIVE_SHARING_NOT_READY_MESSAGE,
  getReadableBreadcrumb,
  isDriveFolderSharesMissingError,
  loadSharedRootIdsForUser,
  resolveReadAccess,
} from "@/lib/drive/folder-access";
import {
  DRIVE_OBJECT_COLUMNS,
  getAncestorChain,
} from "@/lib/drive/objects";
import { resolveMemberLabels } from "@/lib/drive/member-labels";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { DriveObjectRow } from "@/lib/supabase/types";
import type { DriveReadAccess } from "@/lib/drive/folder-access";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * GET /api/drive/objects
 *   ?parentId=<uuid>      list direct children of that folder
 *   (omitted)             list root (parent_id is null)
 *   ?trashed=true         flat list of trashed rows for the current user
 *   ?recent=true          flat list of recently updated files for the current user
 *   ?shared=true          list folders shared with the current user
 *
 * Listings are owner-scoped by default. Shared-viewer folder listings are
 * read-only and tenant-scoped after `resolveReadAccess()` verifies the caller
 * has a share grant on the folder or one of its ancestors.
 *
 */
export async function GET(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const url = new URL(request.url);
  const trashed = url.searchParams.get("trashed") === "true";
  const recent = url.searchParams.get("recent") === "true";
  const shared = url.searchParams.get("shared") === "true";
  const parentIdParam = url.searchParams.get("parentId");

  const admin = supabaseAdmin();

  if (shared) {
    let rootIds: string[];
    try {
      rootIds = await loadSharedRootIdsForUser(admin, {
        tenantId: tenant.tenantId,
        userId: tenant.userId,
      });
    } catch (error) {
      if (isDriveFolderSharesMissingError(error)) {
        return NextResponse.json(
          { error: DRIVE_SHARING_NOT_READY_MESSAGE },
          { status: 503, headers: NO_STORE },
        );
      }
      return NextResponse.json(
        { error: error instanceof Error ? error.message : String(error) },
        { status: 500, headers: NO_STORE },
      );
    }
    if (rootIds.length === 0) {
      return NextResponse.json({ rows: [], breadcrumb: [] }, { headers: NO_STORE });
    }
    const { data, error } = await admin
      .from("drive_objects")
      .select(DRIVE_OBJECT_COLUMNS)
      .eq("tenant_id", tenant.tenantId)
      .or(`onboarding_id.is.null,owner_user_id.eq.${tenant.userId}`)
      .in("id", rootIds)
      .eq("kind", "folder")
      .is("trashed_at", null)
      .order("filename", { ascending: true });
    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { rows: (data ?? []) as DriveObjectRow[], breadcrumb: [] },
      { headers: NO_STORE },
    );
  }

  if (recent) {
    const { data, error } = await admin
      .from("drive_objects")
      .select(DRIVE_OBJECT_COLUMNS)
      .eq("tenant_id", tenant.tenantId)
      .eq("owner_user_id", tenant.userId)
      .eq("kind", "file")
      .is("trashed_at", null)
      .order("updated_at", { ascending: false })
      .limit(50);
    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { rows: (data ?? []) as DriveObjectRow[], breadcrumb: [] },
      { headers: NO_STORE },
    );
  }

  if (trashed) {
    const { data, error } = await admin
      .from("drive_objects")
      .select(DRIVE_OBJECT_COLUMNS)
      .eq("tenant_id", tenant.tenantId)
      .eq("owner_user_id", tenant.userId)
      .not("trashed_at", "is", null)
      .order("trashed_at", { ascending: false });
    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { rows: (data ?? []) as DriveObjectRow[], breadcrumb: [] },
      { headers: NO_STORE },
    );
  }

  // Listing a folder (or root). Validate the parent exists & is live.
  let parentId: string | null = null;
  let parentAccess: DriveReadAccess | null = null;
  if (parentIdParam && parentIdParam !== "root") {
    const resolved = await resolveReadAccess(admin, {
      tenantId: tenant.tenantId,
      userId: tenant.userId,
      objectId: parentIdParam,
    });
    if (!resolved.ok) {
      return NextResponse.json(
        { error: resolved.error === "object not found" ? "folder not found" : resolved.error },
        { status: resolved.status, headers: NO_STORE },
      );
    }
    const parent = resolved.access.object;
    if (parent.kind !== "folder") {
      return NextResponse.json(
        { error: "id is not a folder" },
        { status: 400, headers: NO_STORE },
      );
    }
    if (parent.trashed_at !== null) {
      return NextResponse.json(
        { error: "folder is in trash" },
        { status: 409, headers: NO_STORE },
      );
    }
    parentId = parent.id;
    parentAccess = resolved.access;
  }

  let query = admin
    .from("drive_objects")
    .select(DRIVE_OBJECT_COLUMNS)
    .eq("tenant_id", tenant.tenantId)
    .or(`onboarding_id.is.null,owner_user_id.eq.${tenant.userId}`)
    .is("trashed_at", null)
    // Folders before files, then alphabetical.
    .order("kind", { ascending: true })
    .order("filename", { ascending: true });
  // A shared folder grants access only to its owner's subtree. Root is always personal.
  query = query.eq("owner_user_id", parentAccess?.object.owner_user_id ?? tenant.userId);
  query = parentId === null ? query.is("parent_id", null) : query.eq("parent_id", parentId);

  const { data, error } = await query;
  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_STORE },
    );
  }

  const breadcrumb = parentId
    ? parentAccess?.role === "viewer"
      ? await getReadableBreadcrumb(admin, {
          tenantId: tenant.tenantId,
          objectId: parentId,
          sharedRootId: parentAccess.sharedRootId,
        })
      : (await getAncestorChain(tenant.tenantId, tenant.userId, parentId)).reverse()
    : [];

  const rows = (data ?? []) as DriveObjectRow[];

  // Label the owner of an explicitly shared folder.
  let owners: Record<string, { name: string | null; email: string | null }> | undefined;
  if (parentAccess?.role === "viewer") {
    const foreignOwnerIds = rows
      .map((row) => row.owner_user_id)
      .filter((id): id is string => typeof id === "string" && id !== tenant.userId);
    if (foreignOwnerIds.length > 0) {
      owners = await resolveMemberLabels(admin, foreignOwnerIds);
    }
  }

  // The current location accepts writes from the caller only when it's their
  // own root or one of their own folders. A shared viewer browsing into a
  // member's folder resolves as "viewer" → read-only.
  const folderWritable = !parentAccess || parentAccess.role === "owner";

  return NextResponse.json(
    { rows, breadcrumb, viewerUserId: tenant.userId, owners, folderWritable },
    { headers: NO_STORE },
  );
}
