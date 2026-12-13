import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import { ensureFolderPath } from "@/lib/drive/folders";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { newDriveObjectLocation } from "@/lib/drive/keys";
import { DRIVE_OBJECT_COLUMNS, validateFilename } from "@/lib/drive/objects";
import { DEFAULT_MAX_UPLOAD_BYTES } from "@/lib/drive/quota";
import { presignPut } from "@/lib/r2/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { DriveObjectRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/runtime/drive/init
 *
 * Runtime-only counterpart of /api/drive/uploads/init. The runtime calls
 * this from a tool (e.g. `drive_upload`) to reserve a `drive_objects` row
 * for an agent-generated file and get a presigned R2 PUT URL — the bytes
 * then go directly from the runtime to R2 (which is the whole point of
 * having a runtime-only path: Next.js never sees the bytes, so there's no
 * function size limit on what the agent can write back to Drive).
 *
 * Auth: bearer + X-Mastra-Auth = the tenant's own gateway secret
 * (`isRuntimeRequestAuthorized`), same shape as
 * /api/audit/runtime-events.
 *
 * Body: {
 *   tenantId: string,
 *   ownerUserId: string,           // workspace member the file belongs to
 *   parentSegments: string[],      // folder path (auto-created), under tenant root
 *   filename: string,
 *   mimeType?: string,
 *   sizeBytes?: number,
 *   agentSlug?: string,            // optional — sets owner_agent_id when known
 * }
 *
 * Response: { object: DriveObjectRow, uploadUrl: string }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    ownerUserId?: unknown;
    parentSegments?: unknown;
    filename?: unknown;
    mimeType?: unknown;
    sizeBytes?: unknown;
    agentSlug?: unknown;
  } | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid body" }, { status: 400, headers: NO_STORE });
  }

  const tenantId = stringValue(body.tenantId);
  const ownerUserId = stringValue(body.ownerUserId);
  if (!tenantId) {
    return NextResponse.json({ error: "tenantId is required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (!ownerUserId) {
    return NextResponse.json(
      { error: "ownerUserId is required" },
      { status: 400, headers: NO_STORE },
    );
  }

  const filename = validateFilename(body.filename);
  if (!filename.ok) {
    return NextResponse.json({ error: filename.error }, { status: 400, headers: NO_STORE });
  }

  const segments = Array.isArray(body.parentSegments)
    ? body.parentSegments.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
    : null;
  if (!segments || segments.length === 0) {
    return NextResponse.json(
      { error: "parentSegments must be a non-empty string array" },
      { status: 400, headers: NO_STORE },
    );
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
      { error: `file exceeds per-upload cap (${DEFAULT_MAX_UPLOAD_BYTES} bytes)` },
      { status: 413, headers: NO_STORE },
    );
  }

  const env = serverEnv();
  const admin = supabaseAdmin();

  // Confirm the supplied owner is actually a member of the supplied tenant
  // before we hand out a presigned PUT for that user's drive tree. Without
  // this, a compromised runtime could write arbitrary rows under any user.
  const membership = await admin
    .from("tenant_members")
    .select("tenant_id")
    .eq("tenant_id", tenantId)
    .eq("user_id", ownerUserId)
    .maybeSingle();
  if (membership.error) {
    return NextResponse.json(
      { error: membership.error.message },
      { status: 500, headers: NO_STORE },
    );
  }
  if (!membership.data) {
    return NextResponse.json(
      { error: "ownerUserId is not a member of tenantId" },
      { status: 403, headers: NO_STORE },
    );
  }

  let agentId: string | null = null;
  const agentSlug = stringValue(body.agentSlug);
  if (agentSlug) {
    const { data, error } = await admin
      .from("agents")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("slug", agentSlug)
      .maybeSingle();
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
    }
    agentId = data?.id ?? null;
  }

  let leaf: DriveObjectRow;
  try {
    leaf = await ensureFolderPath({
      tenantId,
      ownerUserId,
      segments,
      origin: "agent_generated",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      { error: `failed to prepare folder path: ${message}` },
      { status: 500, headers: NO_STORE },
    );
  }

  // The key is decided with the id, before the insert (keys.ts says why), so
  // the only unique clash left below is a sibling with the same name.
  const { id: objectId, key } = newDriveObjectLocation(tenantId);
  const insert = await admin
    .from("drive_objects")
    .insert({
      id: objectId,
      tenant_id: tenantId,
      parent_id: leaf.id,
      kind: "file",
      filename: filename.value,
      mime_type: mimeType,
      size_bytes: sizeBytes,
      r2_bucket: env.r2Bucket,
      r2_key: key,
      owner_user_id: ownerUserId,
      owner_agent_id: agentId,
      origin: "agent_generated",
      visibility: "tenant",
      status: "pending",
    })
    .select(DRIVE_OBJECT_COLUMNS)
    .single<DriveObjectRow>();
  if (insert.error || !insert.data) {
    if (insert.error?.code === "23505") {
      return NextResponse.json(
        { error: "a sibling with this name already exists" },
        { status: 409, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { error: insert.error?.message ?? "failed to reserve drive row" },
      { status: 500, headers: NO_STORE },
    );
  }


  const uploadUrl = await presignPut(key, {
    contentType: mimeType,
    expiresIn: 30 * 60,
  });

  return NextResponse.json(
    { object: insert.data, uploadUrl },
    { status: 201, headers: NO_STORE },
  );
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
