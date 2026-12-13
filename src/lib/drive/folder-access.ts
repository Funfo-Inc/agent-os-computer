import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database, DriveObjectRow } from "@/lib/supabase/types";

export type DriveReadRole = "owner" | "viewer";

export type DriveReadAccess = {
  object: DriveObjectRow;
  role: DriveReadRole;
  sharedRootId: string | null;
};

export type DriveReadAccessError = {
  ok: false;
  status: 404 | 500;
  error: string;
};

type AdminClient = SupabaseClient<Database>;

const DRIVE_OBJECT_COLUMNS =
  "id, tenant_id, parent_id, kind, owner_agent_id, owner_user_id, filename, mime_type, size_bytes, r2_bucket, r2_key, etag, origin, visibility, status, trashed_at, created_at, updated_at, onboarding_id, onboarding_agent_slugs";

export const DRIVE_SHARING_NOT_READY_MESSAGE =
  "Drive sharing is not ready yet. Apply the latest database migrations, then retry.";

export function isDriveFolderSharesMissingError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("drive_folder_shares") &&
    (message.includes("schema cache") ||
      message.includes("does not exist") ||
      message.includes("Could not find the table"))
  );
}

/**
 * Folder ids directly shared with `userId`. Descendant access is derived by
 * walking the target object's parent chain, not by materializing a tree.
 */
export async function loadSharedRootIdsForUser(
  admin: AdminClient,
  input: { tenantId: string; userId: string },
): Promise<string[]> {
  const { data, error } = await admin
    .from("drive_folder_shares")
    .select("object_id, drive_objects!inner(tenant_id, kind, trashed_at)")
    .eq("user_id", input.userId)
    .eq("drive_objects.tenant_id", input.tenantId)
    .eq("drive_objects.kind", "folder")
    .is("drive_objects.trashed_at", null);
  if (error) throw new Error(error.message);
  return (data ?? [])
    .map((row) => (row as { object_id?: string | null }).object_id)
    .filter((id): id is string => typeof id === "string");
}

/**
 * Returns ids ordered from the object itself up to the root. This is tenant-
 * scoped rather than owner-scoped so it can validate shared subtrees.
 */
export async function getTenantAncestorIds(
  admin: AdminClient,
  tenantId: string,
  objectId: string,
): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | null = objectId;
  const seen = new Set<string>();
  for (let i = 0; i < 64 && cursor !== null; i += 1) {
    const here: string = cursor;
    if (seen.has(here)) break;
    seen.add(here);
    const result = await admin
      .from("drive_objects")
      .select("id, parent_id")
      .eq("tenant_id", tenantId)
      .eq("id", here)
      .maybeSingle<{ id: string; parent_id: string | null }>();
    if (result.error) throw new Error(result.error.message);
    const row = result.data;
    if (!row) break;
    ids.push(row.id);
    cursor = row.parent_id;
  }
  return ids;
}

/**
 * Breadcrumb helper for shared-viewer routes. Returns ancestor rows ordered
 * from root to leaf, truncated so viewers never see folders above the shared
 * root.
 */
export async function getReadableBreadcrumb(
  admin: AdminClient,
  input: { tenantId: string; objectId: string; sharedRootId: string | null },
): Promise<Array<Pick<DriveObjectRow, "id" | "filename" | "parent_id">>> {
  const chain: Array<Pick<DriveObjectRow, "id" | "filename" | "parent_id">> = [];
  let cursor: string | null = input.objectId;
  const seen = new Set<string>();
  for (let i = 0; i < 64 && cursor !== null; i += 1) {
    const here: string = cursor;
    if (seen.has(here)) break;
    seen.add(here);
    const result = await admin
      .from("drive_objects")
      .select("id, filename, parent_id")
      .eq("tenant_id", input.tenantId)
      .eq("id", here)
      .maybeSingle<Pick<DriveObjectRow, "id" | "filename" | "parent_id">>();
    if (result.error) throw new Error(result.error.message);
    const row = result.data;
    if (!row) break;
    chain.push(row);
    if (input.sharedRootId && row.id === input.sharedRootId) break;
    cursor = row.parent_id;
  }
  return chain.reverse();
}

export async function resolveReadAccess(
  admin: AdminClient,
  input: {
    tenantId: string;
    userId: string;
    objectId: string;
  },
): Promise<{ ok: true; access: DriveReadAccess } | DriveReadAccessError> {
  const objectResult = await admin
    .from("drive_objects")
    .select(DRIVE_OBJECT_COLUMNS)
    .eq("tenant_id", input.tenantId)
    .eq("id", input.objectId)
    .maybeSingle<DriveObjectRow>();
  if (objectResult.error) {
    return { ok: false, status: 500, error: objectResult.error.message };
  }
  const object = objectResult.data;
  if (!object) {
    return { ok: false, status: 404, error: "object not found" };
  }
  if (object.owner_user_id === input.userId) {
    return { ok: true, access: { object, role: "owner", sharedRootId: null } };
  }
  // Personal onboarding files never inherit folder shares.
  if (object.onboarding_id) {
    return { ok: false, status: 404, error: "object not found" };
  }
  if (object.trashed_at !== null) {
    return { ok: false, status: 404, error: "object not found" };
  }
  let ancestorIds: string[];
  try {
    ancestorIds = await getTenantAncestorIds(admin, input.tenantId, object.id);
  } catch (error) {
    return {
      ok: false,
      status: 500,
      error: error instanceof Error ? error.message : String(error),
    };
  }
  if (ancestorIds.length === 0) {
    return { ok: false, status: 404, error: "object not found" };
  }

  const shareResult = await admin
    .from("drive_folder_shares")
    .select("object_id, drive_objects!inner(kind, trashed_at)")
    .eq("user_id", input.userId)
    .in("object_id", ancestorIds)
    .eq("drive_objects.kind", "folder")
    .is("drive_objects.trashed_at", null);
  if (shareResult.error) {
    return { ok: false, status: 500, error: shareResult.error.message };
  }
  const sharedIds = new Set(
    (shareResult.data ?? [])
      .map((row) => (row as { object_id?: string | null }).object_id)
      .filter((id): id is string => typeof id === "string"),
  );
  const sharedRootId = ancestorIds.find((id) => sharedIds.has(id)) ?? null;
  if (!sharedRootId) {
    return { ok: false, status: 404, error: "object not found" };
  }

  return {
    ok: true,
    access: { object, role: "viewer", sharedRootId },
  };
}
