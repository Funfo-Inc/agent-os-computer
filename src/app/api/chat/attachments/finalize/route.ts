import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { DRIVE_OBJECT_COLUMNS, getObject } from "@/lib/drive/objects";
import { browserFileUrl } from "@/lib/r2/browser-file-url";
import { deleteObject, headObject, presignGet } from "@/lib/r2/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { DriveObjectRow } from "@/lib/supabase/types";
import { MAX_CHAT_ATTACHMENT_BYTES } from "@/lib/chat/attachment-limits";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const PRESIGN_EXPIRES_IN_SECONDS = 60 * 60; // 1h — long enough for the agent run

/**
 * POST /api/chat/attachments/finalize
 *   body: { objectId: string }
 *
 * Confirms the browser-direct R2 PUT landed, flips the Drive row to ready,
 * and returns the attachment metadata shape consumed by the chat UI.
 */
export async function POST(request: NextRequest): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    objectId?: unknown;
  } | null;
  if (!body || typeof body.objectId !== "string") {
    return NextResponse.json(
      { error: "objectId is required" },
      { status: 400, headers: NO_STORE },
    );
  }

  const row = await getObject(tenant.tenantId, tenant.userId, body.objectId);
  if (!row) {
    return NextResponse.json(
      { error: "object not found" },
      { status: 404, headers: NO_STORE },
    );
  }
  if (row.kind !== "file") {
    return NextResponse.json(
      { error: "cannot finalize a folder" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (row.r2_key === null) {
    return NextResponse.json(
      { error: "object is missing its R2 key" },
      { status: 500, headers: NO_STORE },
    );
  }

  const head = await headObject(row.r2_key);
  if (!head.exists) {
    return NextResponse.json(
      { error: "object not present in R2 — did the upload finish?" },
      { status: 409, headers: NO_STORE },
    );
  }

  // The size given when the upload began is only what the browser said, and
  // leaving it out skipped the check altogether. What landed is what counts:
  // a file over the limit is removed, not kept.
  if (head.contentLength !== null && head.contentLength > MAX_CHAT_ATTACHMENT_BYTES) {
    await deleteObject(row.r2_key).catch(() => undefined);
    await supabaseAdmin().from("drive_objects").delete().eq("tenant_id", tenant.tenantId).eq("id", row.id).eq("status", "pending");
    return NextResponse.json(
      { error: "This file is larger than the limit for a chat attachment." },
      { status: 413, headers: NO_STORE },
    );
  }

  const { data, error } = await supabaseAdmin()
    .from("drive_objects")
    .update({
      status: "ready",
      size_bytes: head.contentLength ?? row.size_bytes,
      etag: head.etag,
      mime_type: head.contentType ?? row.mime_type,
    })
    .eq("tenant_id", tenant.tenantId)
    .eq("owner_user_id", tenant.userId)
    .eq("id", row.id)
    .select(DRIVE_OBJECT_COLUMNS)
    .single<DriveObjectRow>();
  if (error || !data) {
    return NextResponse.json(
      { error: error?.message ?? "failed to finalize upload" },
      { status: 500, headers: NO_STORE },
    );
  }

  const downloadUrl = browserFileUrl(await presignGet(data.r2_key as string, {
    expiresIn: PRESIGN_EXPIRES_IN_SECONDS,
    downloadFilename: data.filename,
  }));

  return NextResponse.json(
    {
      attachment: {
        driveObjectId: data.id,
        parentFolderId: data.parent_id,
        filename: data.filename,
        mimeType: data.mime_type ?? "application/octet-stream",
        sizeBytes: data.size_bytes,
        downloadUrl,
        downloadUrlExpiresAt: new Date(
          Date.now() + PRESIGN_EXPIRES_IN_SECONDS * 1000,
        ).toISOString(),
      },
    },
    { headers: NO_STORE },
  );
}
