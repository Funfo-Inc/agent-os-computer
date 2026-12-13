import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import { currentTenant } from "@/lib/api/current-tenant";
import { newDriveObjectLocation } from "@/lib/drive/keys";
import { DRIVE_OBJECT_COLUMNS, assertParent, validateFilename } from "@/lib/drive/objects";
import { DEFAULT_MAX_UPLOAD_BYTES } from "@/lib/drive/quota";
import { browserFileUrl } from "@/lib/r2/browser-file-url";
import { presignPut } from "@/lib/r2/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { DriveObjectRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/drive/uploads/init
 *   body: { filename: string, mimeType?: string, sizeBytes?: number,
 *           parentId?: string | null }
 *
 * Reserves a `pending` drive_objects row and returns a presigned PUT URL
 * for the browser to ship the bytes directly to R2. The client then
 * confirms via /finalize, which marks the row `ready` and records etag/size.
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
    filename?: unknown;
    mimeType?: unknown;
    sizeBytes?: unknown;
    parentId?: unknown;
  } | null;
  if (!body) {
    return NextResponse.json(
      { error: "invalid JSON body" },
      { status: 400, headers: NO_STORE },
    );
  }

  const name = validateFilename(body.filename);
  if (!name.ok) {
    return NextResponse.json({ error: name.error }, { status: 400, headers: NO_STORE });
  }

  const mimeType =
    typeof body.mimeType === "string" && body.mimeType.length > 0
      ? body.mimeType
      : "application/octet-stream";

  const sizeBytes =
    typeof body.sizeBytes === "number" && Number.isFinite(body.sizeBytes) && body.sizeBytes >= 0
      ? Math.floor(body.sizeBytes)
      : null;

  if (sizeBytes !== null && sizeBytes > DEFAULT_MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      {
        error: `file exceeds per-upload cap (${DEFAULT_MAX_UPLOAD_BYTES} bytes)`,
      },
      { status: 413, headers: NO_STORE },
    );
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

  const env = serverEnv();
  const admin = supabaseAdmin();

  // The key is decided with the id, before the insert (keys.ts says why), so
  // the only unique clash left below is a sibling with the same name.
  const { id: objectId, key } = newDriveObjectLocation(tenant.tenantId);
  const { data: row, error: insertError } = await admin
    .from("drive_objects")
    .insert({
      id: objectId,
      tenant_id: tenant.tenantId,
      parent_id: parentId,
      kind: "file",
      filename: name.value,
      mime_type: mimeType,
      size_bytes: sizeBytes,
      r2_bucket: env.r2Bucket,
      r2_key: key,
      owner_user_id: tenant.userId,
      origin: "user_upload",
      visibility: "tenant",
      status: "pending",
    })
    .select(DRIVE_OBJECT_COLUMNS)
    .single<DriveObjectRow>();
  if (insertError) {
    if (insertError.code === "23505") {
      return NextResponse.json(
        { error: "a sibling with this name already exists" },
        { status: 409, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { error: insertError.message },
      { status: 500, headers: NO_STORE },
    );
  }


  const uploadUrl = browserFileUrl(await presignPut(key, {
    contentType: mimeType,
    expiresIn: 600,
  }));

  return NextResponse.json(
    { object: row, uploadUrl },
    { status: 201, headers: NO_STORE },
  );
}
