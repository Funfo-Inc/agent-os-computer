import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { createInboxNotifications } from "@/lib/inbox/notify";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Params = { params: Promise<{ objectId: string }> };

type FolderShareRow = {
  user_id: string;
  shared_by: string | null;
  shared_at: string;
};

type FolderSharePayload = {
  userId: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
  sharedBy: string | null;
  sharedAt: string;
};

type ShareableFolder = {
  id: string;
  filename: string;
  owner_user_id: string | null;
  kind: string;
  trashed_at: string | null;
};

export async function GET(_request: Request, { params }: Params) {
  const { objectId } = await params;
  if (!objectId || !UUID_RE.test(objectId)) {
    return NextResponse.json(
      { error: "invalid objectId" },
      { status: 400, headers: NO_STORE },
    );
  }

  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();
  const folder = await getShareableFolder(admin, {
    tenantId: tenant.tenantId,
    userId: tenant.userId,
    objectId,
  });
  if (!folder.ok) return folder.response;

  const shares = await loadShares(admin, objectId);
  return NextResponse.json(
    { shares, ownerUserId: folder.row.owner_user_id },
    { headers: NO_STORE },
  );
}

export async function POST(request: Request, { params }: Params) {
  const { objectId } = await params;
  if (!objectId || !UUID_RE.test(objectId)) {
    return NextResponse.json(
      { error: "invalid objectId" },
      { status: 400, headers: NO_STORE },
    );
  }

  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  let body: { userIds?: unknown };
  try {
    body = (await request.json()) as { userIds?: unknown };
  } catch {
    return NextResponse.json(
      { error: "invalid JSON body" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!Array.isArray(body.userIds)) {
    return NextResponse.json(
      { error: "userIds must be an array of UUIDs" },
      { status: 400, headers: NO_STORE },
    );
  }

  const requestedUserIds = Array.from(
    new Set(
      body.userIds.filter(
        (value): value is string =>
          typeof value === "string" && UUID_RE.test(value),
      ),
    ),
  );

  const admin = supabaseAdmin();
  const folder = await getShareableFolder(admin, {
    tenantId: tenant.tenantId,
    userId: tenant.userId,
    objectId,
  });
  if (!folder.ok) return folder.response;

  let validUserIds: string[] = [];
  if (requestedUserIds.length > 0) {
    const { data, error } = await admin
      .from("tenant_members")
      .select("user_id")
      .eq("tenant_id", tenant.tenantId)
      .in("user_id", requestedUserIds);
    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_STORE },
      );
    }
    validUserIds = (data ?? [])
      .map((row) => (row as { user_id: string }).user_id)
      .filter((id) => id !== tenant.userId);
  }

  let addedUserIds: string[] = [];
  if (validUserIds.length > 0) {
    const existingShares = await admin
      .from("drive_folder_shares")
      .select("user_id")
      .eq("object_id", objectId)
      .in("user_id", validUserIds);
    if (existingShares.error) {
      return NextResponse.json(
        { error: existingShares.error.message },
        { status: 500, headers: NO_STORE },
      );
    }
    const existingUserIds = new Set(
      (existingShares.data ?? []).map((row) => (row as { user_id: string }).user_id),
    );
    addedUserIds = validUserIds.filter((userId) => !existingUserIds.has(userId));

    const rows = validUserIds.map((userId) => ({
      object_id: objectId,
      user_id: userId,
      shared_by: tenant.userId,
    }));
    const { error } = await admin
      .from("drive_folder_shares")
      .upsert(rows, { onConflict: "object_id,user_id" });
    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_STORE },
      );
    }

    if (addedUserIds.length > 0) {
      const notificationRows = addedUserIds.map((userId) => ({
        tenant_id: tenant.tenantId,
        user_id: userId,
        kind: "drive_folder_shared",
        payload: {
          objectId,
          folderName: folder.row.filename,
          ownerUserId: folder.row.owner_user_id,
          sharedBy: tenant.userId,
        },
      }));
      const { error: notifyError } = await createInboxNotifications(admin, notificationRows);
      if (notifyError) {
        return NextResponse.json(
          { error: notifyError.message },
          { status: 500, headers: NO_STORE },
        );
      }
    }
  }

  const shares = await loadShares(admin, objectId);
  return NextResponse.json({ shares, addedUserIds }, { headers: NO_STORE });
}

async function getShareableFolder(
  admin: ReturnType<typeof supabaseAdmin>,
  input: { tenantId: string; userId: string; objectId: string },
): Promise<
  | { ok: true; row: ShareableFolder }
  | { ok: false; response: NextResponse<{ error: string }> }
> {
  const { data, error } = await admin
    .from("drive_objects")
    .select("id, filename, owner_user_id, kind, trashed_at")
    .eq("tenant_id", input.tenantId)
    .eq("id", input.objectId)
    .maybeSingle<ShareableFolder>();
  if (error) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_STORE },
      ),
    };
  }
  if (!data || data.kind !== "folder" || data.trashed_at !== null) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "folder not found" },
        { status: 404, headers: NO_STORE },
      ),
    };
  }
  if (data.owner_user_id !== input.userId) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "only the folder owner can manage shares" },
        { status: 403, headers: NO_STORE },
      ),
    };
  }
  return { ok: true, row: data };
}

async function loadShares(
  admin: ReturnType<typeof supabaseAdmin>,
  objectId: string,
): Promise<FolderSharePayload[]> {
  const { data, error } = await admin
    .from("drive_folder_shares")
    .select("user_id, shared_by, shared_at")
    .eq("object_id", objectId)
    .order("shared_at", { ascending: false });
  if (error || !data) return [];
  const rows = data as FolderShareRow[];
  return Promise.all(rows.map((row) => hydrateShare(admin, row)));
}

async function hydrateShare(
  admin: ReturnType<typeof supabaseAdmin>,
  row: FolderShareRow,
): Promise<FolderSharePayload> {
  const { data, error } = await admin.auth.admin.getUserById(row.user_id);
  if (error || !data?.user) {
    return {
      userId: row.user_id,
      email: null,
      name: null,
      avatarUrl: null,
      sharedBy: row.shared_by,
      sharedAt: row.shared_at,
    };
  }
  const u = data.user;
  const meta = (u.user_metadata ?? {}) as Record<string, unknown>;
  return {
    userId: u.id,
    email: u.email ?? null,
    name:
      (typeof meta.username === "string" ? meta.username : null) ??
      (typeof meta.full_name === "string" ? meta.full_name : null) ??
      (typeof meta.name === "string" ? meta.name : null) ??
      null,
    avatarUrl: typeof meta.avatar_url === "string" ? meta.avatar_url : null,
    sharedBy: row.shared_by,
    sharedAt: row.shared_at,
  };
}
