import "server-only";

import { resolveReadAccess } from "@/lib/drive/folder-access";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { DriveObjectRow } from "@/lib/supabase/types";

/**
 * Per-user Drive helpers shared by the `/api/drive/*` route handlers.
 *
 * All lookups are tenant-scoped and owner-scoped. A stray id from another
 * tenant or another workspace member resolves as "not found", the same
 * shape every route uses.
 */

const ALL_COLUMNS =
  "id, tenant_id, parent_id, kind, owner_agent_id, owner_user_id, filename, mime_type, size_bytes, r2_bucket, r2_key, etag, origin, visibility, status, trashed_at, created_at, updated_at, onboarding_id, onboarding_agent_slugs";

export type DriveLookupError =
  | { ok: false; status: 400 | 404 | 409; error: string };

export type DriveObjectLive = DriveObjectRow & { trashed_at: null };

/** Soft length cap to keep URLs and UI sane. */
const FILENAME_MAX = 255;

/** Forbidden in filenames (control chars + path separators). */
const FILENAME_FORBIDDEN = /[\u0000-\u001f\u007f/\\]/;

export function validateFilename(
  name: unknown,
): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof name !== "string") {
    return { ok: false, error: "filename must be a string" };
  }
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: "filename is required" };
  }
  if (trimmed.length > FILENAME_MAX) {
    return { ok: false, error: `filename exceeds ${FILENAME_MAX} chars` };
  }
  if (FILENAME_FORBIDDEN.test(trimmed)) {
    return { ok: false, error: "filename contains forbidden characters" };
  }
  if (trimmed === "." || trimmed === "..") {
    return { ok: false, error: "filename is reserved" };
  }
  return { ok: true, value: trimmed };
}

/**
 * Fetch a single drive_object scoped to the tenant. Returns null when the
 * row doesn't exist (or belongs to a different tenant).
 */
export async function getObject(
  tenantId: string,
  ownerUserId: string,
  objectId: string,
): Promise<DriveObjectRow | null> {
  const { data, error } = await supabaseAdmin()
    .from("drive_objects")
    .select(ALL_COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("owner_user_id", ownerUserId)
    .eq("id", objectId)
    .maybeSingle<DriveObjectRow>();
  if (error) {
    console.error("[drive] getObject failed", { tenantId, ownerUserId, objectId, error });
    throw new Error(error.message);
  }
  return data ?? null;
}

/**
 * Fetch a Drive object when the caller either owns it or has view-only access
 * through a folder share on this object or one of its ancestors.
 */
export async function getReadableObject(
  tenantId: string,
  userId: string,
  objectId: string,
): Promise<DriveObjectRow | null> {
  const result = await resolveReadAccess(supabaseAdmin(), {
    tenantId,
    userId,
    objectId,
  });
  if (!result.ok) {
    if (result.status === 404) return null;
    throw new Error(result.error);
  }
  return result.access.object;
}

/**
 * Confirm a parent target is acceptable: null = tenant root (always ok), or
 * an existing live folder owned by this tenant.
 */
export async function assertParent(
  tenantId: string,
  ownerUserId: string,
  parentId: string | null,
): Promise<{ ok: true } | DriveLookupError> {
  if (parentId === null) return { ok: true };
  const parent = await getObject(tenantId, ownerUserId, parentId);
  if (!parent) return { ok: false, status: 404, error: "parent not found" };
  if (parent.kind !== "folder") {
    return { ok: false, status: 400, error: "parent is not a folder" };
  }
  if (parent.trashed_at !== null) {
    return { ok: false, status: 409, error: "parent is in trash" };
  }
  return { ok: true };
}

/**
 * Collect all descendant ids of `rootId` via iterative BFS over `parent_id`
 * (works for arbitrarily deep trees without an RPC). When `includeRoot` is
 * true the root id is included as the first element.
 */
export async function collectDescendantIds(
  tenantId: string,
  ownerUserId: string,
  rootId: string,
  includeRoot = true,
): Promise<string[]> {
  const admin = supabaseAdmin();
  const out: string[] = includeRoot ? [rootId] : [];
  let frontier: string[] = [rootId];
  // Hard cap to defend against pathological data. v1 caps a tenant well
  // below this; revisit when sharing/quota work lands.
  const MAX_NODES = 50_000;
  while (frontier.length > 0) {
    const { data, error } = await admin
      .from("drive_objects")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("owner_user_id", ownerUserId)
      .in("parent_id", frontier);
    if (error) throw new Error(error.message);
    const childIds = (data ?? []).map((r) => r.id as string);
    if (childIds.length === 0) break;
    out.push(...childIds);
    if (out.length > MAX_NODES) {
      throw new Error(`drive subtree exceeds ${MAX_NODES} nodes`);
    }
    frontier = childIds;
  }
  return out;
}

/**
 * Tenant-wide descendant traversal for non-user Drive automation (for
 * example agent/task watchers). User-facing `/api/drive/*` routes should use
 * `collectDescendantIds()` instead so they remain owner-scoped.
 */
export async function collectTenantDescendantIds(
  tenantId: string,
  rootId: string,
  includeRoot = true,
): Promise<string[]> {
  const admin = supabaseAdmin();
  const out: string[] = includeRoot ? [rootId] : [];
  let frontier: string[] = [rootId];
  const MAX_NODES = 50_000;
  while (frontier.length > 0) {
    const { data, error } = await admin
      .from("drive_objects")
      .select("id")
      .eq("tenant_id", tenantId)
      .in("parent_id", frontier);
    if (error) throw new Error(error.message);
    const childIds = (data ?? []).map((r) => r.id as string);
    if (childIds.length === 0) break;
    out.push(...childIds);
    if (out.length > MAX_NODES) {
      throw new Error(`drive subtree exceeds ${MAX_NODES} nodes`);
    }
    frontier = childIds;
  }
  return out;
}

/**
 * Returns true if moving `objectId` under `newParentId` would create a
 * cycle (i.e. `newParentId` is the object itself or one of its descendants).
 * `newParentId === null` (root) can never create a cycle.
 */
export async function wouldCreateCycle(
  tenantId: string,
  ownerUserId: string,
  objectId: string,
  newParentId: string | null,
): Promise<boolean> {
  if (newParentId === null) return false;
  if (newParentId === objectId) return true;
  const descendants = await collectDescendantIds(tenantId, ownerUserId, objectId, false);
  return descendants.includes(newParentId);
}

/**
 * Walk parent chain from `objectId` to the root, returning ancestors
 * ordered from immediate parent → root. Used by listings to render
 * breadcrumbs.
 */
export async function getAncestorChain(
  tenantId: string,
  ownerUserId: string,
  objectId: string,
): Promise<Array<Pick<DriveObjectRow, "id" | "filename" | "parent_id">>> {
  const admin = supabaseAdmin();
  const chain: Array<Pick<DriveObjectRow, "id" | "filename" | "parent_id">> = [];
  let cursor: string | null = objectId;
  const seen = new Set<string>();
  // Defensive bound — drive trees should never approach this depth.
  for (let i = 0; i < 64 && cursor !== null; i += 1) {
    const here: string = cursor;
    if (seen.has(here)) break;
    seen.add(here);
    const result = await admin
      .from("drive_objects")
      .select("id, filename, parent_id")
      .eq("tenant_id", tenantId)
      .eq("owner_user_id", ownerUserId)
      .eq("id", here)
      .maybeSingle();
    if (result.error) throw new Error(result.error.message);
    const row = result.data as
      | Pick<DriveObjectRow, "id" | "filename" | "parent_id">
      | null;
    if (!row) break;
    chain.push(row);
    cursor = row.parent_id;
  }
  return chain;
}

export const DRIVE_OBJECT_COLUMNS = ALL_COLUMNS;
