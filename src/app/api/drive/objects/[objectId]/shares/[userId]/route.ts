import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Params = { params: Promise<{ objectId: string; userId: string }> };

export async function DELETE(_request: Request, { params }: Params) {
  const { objectId, userId } = await params;
  if (!objectId || !UUID_RE.test(objectId)) {
    return NextResponse.json(
      { error: "invalid objectId" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!userId || !UUID_RE.test(userId)) {
    return NextResponse.json(
      { error: "invalid userId" },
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
  const { data, error: folderError } = await admin
    .from("drive_objects")
    .select("id, owner_user_id, kind, trashed_at")
    .eq("tenant_id", tenant.tenantId)
    .eq("id", objectId)
    .maybeSingle<{
      id: string;
      owner_user_id: string | null;
      kind: string;
      trashed_at: string | null;
    }>();
  if (folderError) {
    return NextResponse.json(
      { error: folderError.message },
      { status: 500, headers: NO_STORE },
    );
  }
  if (!data || data.kind !== "folder" || data.trashed_at !== null) {
    return NextResponse.json(
      { error: "folder not found" },
      { status: 404, headers: NO_STORE },
    );
  }
  if (data.owner_user_id !== tenant.userId) {
    return NextResponse.json(
      { error: "only the folder owner can revoke shares" },
      { status: 403, headers: NO_STORE },
    );
  }

  const { error } = await admin
    .from("drive_folder_shares")
    .delete()
    .eq("object_id", objectId)
    .eq("user_id", userId);
  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_STORE },
    );
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
