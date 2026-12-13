import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import { currentTenant } from "@/lib/api/current-tenant";
import {
  pickAvailableFilename,
  uploadDateFolderName,
} from "@/lib/drive/chat-uploads";
import {
  CHAT_UPLOADS_FOLDER_NAME,
  FEED_UPLOADS_FOLDER_NAME,
  PAGE_UPLOADS_FOLDER_NAME,
  ensureFolderPath,
  safeFolderNameForUser,
} from "@/lib/drive/folders";
import { MAX_CHAT_ATTACHMENT_BYTES } from "@/lib/chat/attachment-limits";
import { newDriveObjectLocation } from "@/lib/drive/keys";
import { DRIVE_OBJECT_COLUMNS, validateFilename } from "@/lib/drive/objects";
import { browserFileUrl } from "@/lib/r2/browser-file-url";
import { presignPut } from "@/lib/r2/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { DriveObjectRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Chat attachments are typically smaller than full Drive uploads (images,
// PDFs, spreadsheets). The per-file cap lives in MAX_CHAT_ATTACHMENT_BYTES,
// shared with the composer UI and kept in lockstep with the runtime's
// staging threshold so anything uploadable is also processable.
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/chat/attachments
 *
 * Reserve a chat attachment row and return a browser-direct R2 PUT URL.
 * Files land inside the user's Drive at:
 *
 *   <user email>/Chat uploads/<YYYY-MM-DD>/<filename>
 *
 * The per-day folder keeps the chat-uploads view from turning into one
 * giant flat list — each calendar day's attachments are grouped together.
 *
 * `context: "feed"` swaps the second segment for the feed's own folder
 * (`Feed uploads`) — feed-channel attachments are workspace-visible from the
 * moment they're posted, so they get a dedicated home instead of mixing into
 * the chat pile. `context: "page"` does the same for a video added to a
 * Project Page from its editor (`Page uploads`): everyone who opens the Page
 * can play it. Everything else about the lane is identical.
 *
 * The browser uploads bytes directly to R2, then calls
 * /api/chat/attachments/finalize to mark the row ready and receive the
 * attachment metadata used by CopilotKit.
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
    filename?: unknown;
    mimeType?: unknown;
    sizeBytes?: unknown;
    context?: unknown;
  } | null;
  if (!body) {
    return NextResponse.json(
      { error: "invalid JSON body" },
      { status: 400, headers: NO_STORE },
    );
  }

  const filenameCheck = validateFilename(body.filename);
  if (!filenameCheck.ok) {
    return NextResponse.json(
      { error: filenameCheck.error },
      { status: 400, headers: NO_STORE },
    );
  }
  const filename = filenameCheck.value;
  const mimeType =
    typeof body.mimeType === "string" && body.mimeType.length > 0
      ? body.mimeType
      : "application/octet-stream";
  const sizeBytes =
    typeof body.sizeBytes === "number" && Number.isFinite(body.sizeBytes) && body.sizeBytes >= 0
      ? Math.floor(body.sizeBytes)
      : null;

  if (sizeBytes !== null && sizeBytes > MAX_CHAT_ATTACHMENT_BYTES) {
    const capMb = Math.floor(MAX_CHAT_ATTACHMENT_BYTES / (1024 * 1024));
    return NextResponse.json(
      {
        error: `file exceeds the ${capMb} MB chat attachment limit`,
      },
      { status: 413, headers: NO_STORE },
    );
  }

  // <email>/Chat uploads — falls back to a stable user id slug when the
  // auth provider didn't give us an email (rare, e.g. service users).
  const fallback = `user-${tenant.userId.slice(0, 8)}`;
  const ownerSegment = safeFolderNameForUser(tenant.userEmail, fallback);
  const uploadsFolder =
    body.context === "feed"
      ? FEED_UPLOADS_FOLDER_NAME
      : body.context === "page"
        ? PAGE_UPLOADS_FOLDER_NAME
        : CHAT_UPLOADS_FOLDER_NAME;
  const dateSegment = uploadDateFolderName();

  let leaf: DriveObjectRow;
  try {
    leaf = await ensureFolderPath({
      tenantId: tenant.tenantId,
      ownerUserId: tenant.userId,
      segments: [ownerSegment, uploadsFolder, dateSegment],
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      { error: `failed to prepare chat uploads folder: ${message}` },
      { status: 500, headers: NO_STORE },
    );
  }

  const env = serverEnv();
  const admin = supabaseAdmin();

  // Resolve sibling-name collisions (foo.pdf already exists in the folder)
  // by appending a short timestamp suffix before the extension. Keeping the
  // collision-resolution server-side prevents two simultaneous uploads of
  // the same filename from racing each other or surfacing 23505s to the
  // user.
  const finalFilename = await pickAvailableFilename(
    tenant.tenantId,
    leaf.id,
    filename,
  );

  // The key is decided with the id, before the insert (keys.ts says why).
  const { id: objectId, key } = newDriveObjectLocation(tenant.tenantId);
  const { data: row, error: insertError } = await admin
    .from("drive_objects")
    .insert({
      id: objectId,
      tenant_id: tenant.tenantId,
      parent_id: leaf.id,
      kind: "file",
      filename: finalFilename,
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
  if (insertError || !row) {
    return NextResponse.json(
      { error: insertError?.message ?? "failed to reserve drive row" },
      { status: 500, headers: NO_STORE },
    );
  }

  const uploadUrl = browserFileUrl(await presignPut(key, {
    contentType: mimeType,
    expiresIn: 600,
  }));

  return NextResponse.json(
    {
      object: row,
      uploadUrl,
      attachment: {
        driveObjectId: row.id,
        parentFolderId: leaf.id,
        filename: finalFilename,
        mimeType,
        sizeBytes,
      },
    },
    { status: 201, headers: NO_STORE },
  );
}
