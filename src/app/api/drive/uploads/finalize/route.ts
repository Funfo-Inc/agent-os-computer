import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { DRIVE_OBJECT_COLUMNS, getObject } from "@/lib/drive/objects";
import { deleteObject, headObject } from "@/lib/r2/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { DriveObjectRow } from "@/lib/supabase/types";
import { scheduleDriveWatchNudge } from "@/lib/tasks/run-due-agent-tickets";
import { DEFAULT_MAX_UPLOAD_BYTES } from "@/lib/drive/quota";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Headroom for the post-response drive-watch nudge, which waits one settle
// window before dispatching. The response itself returns well before this.
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/drive/uploads/finalize
 *   body: { objectId: string }
 *
 * Confirms the browser-direct PUT actually landed in R2, then flips the
 * row from `pending` → `ready` and records the real `size_bytes`/`etag`.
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
  if (head.contentLength !== null && head.contentLength > DEFAULT_MAX_UPLOAD_BYTES) {
    await deleteObject(row.r2_key).catch(() => undefined);
    await supabaseAdmin().from("drive_objects").delete().eq("tenant_id", tenant.tenantId).eq("id", row.id).eq("status", "pending");
    return NextResponse.json(
      { error: "This file is larger than the limit for one upload." },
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
  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_STORE },
    );
  }

  // Snappy drive-watch path: if this file landed in a watched folder, nudge the
  // dispatcher (after a settle window) instead of waiting for the next cron
  // tick. Best-effort; the periodic Vercel Cron is the backstop.
  scheduleDriveWatchNudge({
    tenantId: tenant.tenantId,
    folderId: data.parent_id,
    origin: request.nextUrl.origin,
  });

  return NextResponse.json({ object: data }, { headers: NO_STORE });
}
