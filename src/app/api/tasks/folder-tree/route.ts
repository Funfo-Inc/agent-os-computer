import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import {
  isDriveFolderSharesMissingError,
  loadSharedRootIdsForUser,
} from "@/lib/drive/folder-access";
import { collectTenantDescendantIds } from "@/lib/drive/objects";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export type TaskFolderNode = {
  id: string;
  name: string;
  parentId: string | null;
  /** Slash-joined breadcrumb of ancestor names + this folder. */
  path: string;
};

/**
 * GET /api/tasks/folder-tree
 *
 * Returns every watchable live folder in the active tenant's drive, flattened
 * with a precomputed `path` so the task create / detail dialogs can
 * render a folder picker without re-traversing the tree on the client.
 *
 * Watchable means "owned by me" or inside a folder explicitly shared with me.
 * We intentionally hide other members' personal folders.
 */
export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();
  const { data: owned, error } = await admin
    .from("drive_objects")
    .select("id, parent_id, filename")
    .eq("tenant_id", tenant.tenantId)
    .eq("owner_user_id", tenant.userId)
    .eq("kind", "folder")
    .is("trashed_at", null)
    .order("filename", { ascending: true });
  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_STORE },
    );
  }

  let sharedRootIds: string[] = [];
  try {
    sharedRootIds = await loadSharedRootIdsForUser(admin, {
      tenantId: tenant.tenantId,
      userId: tenant.userId,
    });
  } catch (error) {
    if (!isDriveFolderSharesMissingError(error)) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : String(error) },
        { status: 500, headers: NO_STORE },
      );
    }
    // If a developer has not applied the sharing migration yet, the task
    // picker can still safely show owned folders instead of failing closed.
    sharedRootIds = [];
  }
  const sharedIds = new Set<string>();
  for (const rootId of sharedRootIds) {
    const ids = await collectTenantDescendantIds(tenant.tenantId, rootId, true);
    for (const id of ids) sharedIds.add(id);
  }

  let sharedRows: { id: string; parent_id: string | null; filename: string }[] = [];
  if (sharedIds.size > 0) {
    const { data: sharedFolders, error: sharedError } = await admin
      .from("drive_objects")
      .select("id, parent_id, filename")
      .eq("tenant_id", tenant.tenantId)
      .eq("kind", "folder")
      .is("trashed_at", null)
      .in("id", Array.from(sharedIds));
    if (sharedError) {
      return NextResponse.json(
        { error: sharedError.message },
        { status: 500, headers: NO_STORE },
      );
    }
    sharedRows = (sharedFolders ?? []) as {
      id: string;
      parent_id: string | null;
      filename: string;
    }[];
  }

  const rowMap = new Map<string, { id: string; parent_id: string | null; filename: string }>();
  for (const row of (owned ?? []) as { id: string; parent_id: string | null; filename: string }[]) {
    rowMap.set(row.id, row);
  }
  for (const row of sharedRows) rowMap.set(row.id, row);
  const rows = Array.from(rowMap.values());
  const byId = new Map<string, { id: string; parent_id: string | null; filename: string }>();
  for (const row of rows) byId.set(row.id, row);

  const buildPath = (id: string): string => {
    const segments: string[] = [];
    const seen = new Set<string>();
    let cursor: string | null = id;
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const node = byId.get(cursor);
      if (!node) break;
      segments.unshift(node.filename);
      cursor = node.parent_id;
    }
    return `/${segments.join("/")}`;
  };

  const folders: TaskFolderNode[] = rows
    .map((row) => ({
      id: row.id,
      name: row.filename,
      parentId: row.parent_id,
      path: buildPath(row.id),
    }))
    .sort((a, b) => a.path.localeCompare(b.path));

  return NextResponse.json({ folders }, { headers: NO_STORE });
}
