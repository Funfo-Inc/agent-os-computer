import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { DRIVE_OBJECT_COLUMNS } from "@/lib/drive/objects";
import { DEFAULT_MAX_UPLOAD_BYTES } from "@/lib/drive/quota";
import { headObject, presignGet } from "@/lib/r2/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { DriveObjectRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const PRESIGN_EXPIRES_IN_SECONDS = 60 * 60;

/**
 * POST /api/runtime/drive/finalize
 *
 * Counterpart of /api/runtime/drive/init. Once the runtime has PUT the
 * bytes directly to R2 using the presigned URL we returned, it calls this
 * to flip the row from `pending` → `ready` and pick up a presigned GET
 * URL the agent can hand back to the user.
 *
 * Body: { tenantId: string, objectId: string }
 * Response: { object: DriveObjectRow, downloadUrl: string, downloadUrlExpiresAt: string }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    objectId?: unknown;
  } | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid body" }, { status: 400, headers: NO_STORE });
  }

  const tenantId = stringValue(body.tenantId);
  const objectId = stringValue(body.objectId);
  if (!tenantId || !objectId) {
    return NextResponse.json(
      { error: "tenantId and objectId are required" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  const lookup = await admin
    .from("drive_objects")
    .select(DRIVE_OBJECT_COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("id", objectId)
    .maybeSingle<DriveObjectRow>();
  if (lookup.error) {
    return NextResponse.json({ error: lookup.error.message }, { status: 500, headers: NO_STORE });
  }
  const row = lookup.data;
  if (!row || row.onboarding_id) {
    return NextResponse.json({ error: "object not found" }, { status: 404, headers: NO_STORE });
  }
  // Finalizing is the last step of an upload this agent computer started. A
  // file that is already ready has nothing to finalize, and answering anyway
  // handed out a download link for any file in the agent computer by its id,
  // past the per-person check `drive/download` makes.
  if (row.status !== "pending") {
    return NextResponse.json({ error: "this file is already finalized" }, { status: 409, headers: NO_STORE });
  }
  if (row.kind !== "file") {
    return NextResponse.json(
      { error: "cannot finalize a folder" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!row.r2_key) {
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
  if (head.contentLength !== null && head.contentLength > DEFAULT_MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      { error: `file exceeds per-upload cap (${DEFAULT_MAX_UPLOAD_BYTES} bytes)` },
      { status: 413, headers: NO_STORE },
    );
  }

  const finalize = await admin
    .from("drive_objects")
    .update({
      status: "ready",
      size_bytes: head.contentLength ?? row.size_bytes,
      etag: head.etag,
      mime_type: head.contentType ?? row.mime_type,
    })
    .eq("tenant_id", tenantId)
    .eq("id", row.id)
    .select(DRIVE_OBJECT_COLUMNS)
    .single<DriveObjectRow>();
  if (finalize.error || !finalize.data) {
    return NextResponse.json(
      { error: finalize.error?.message ?? "finalize failed" },
      { status: 500, headers: NO_STORE },
    );
  }

  // Deliberately NO inbox notification here. Agent uploads used to file a
  // `drive_object_created` notification per finalized file, which turned
  // noisy once drive_upload joined the baseline every agent carries — a
  // single agent_run file handoff produced two pings. Files surface in the
  // Drive UI (and as `<file:…>` chips in the reply that produced them); the
  // notification kind and its renderers stay only for pre-existing rows.

  const downloadUrl = await presignGet(row.r2_key, {
    expiresIn: PRESIGN_EXPIRES_IN_SECONDS,
    downloadFilename: finalize.data.filename,
  });

  return NextResponse.json(
    {
      object: finalize.data,
      downloadUrl,
      downloadUrlExpiresAt: new Date(
        Date.now() + PRESIGN_EXPIRES_IN_SECONDS * 1000,
      ).toISOString(),
    },
    { headers: NO_STORE },
  );
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
