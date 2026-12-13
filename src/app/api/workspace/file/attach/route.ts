import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { uploadDateFolderName } from "@/lib/drive/chat-uploads";
import {
  CHAT_UPLOADS_FOLDER_NAME,
  FEED_UPLOADS_FOLDER_NAME,
  ensureFolderPath,
  safeFolderNameForUser,
} from "@/lib/drive/folders";
import { copyWorkspaceFileIntoDrive } from "@/lib/drive/workspace-file-copy";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// The route reads the file bytes out of the runtime over exec and re-uploads
// them to R2 — give large files room to make the round trip.
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/workspace/file/attach
 *
 * "Attach from an agent's workspace": copy one file out of an agent's
 * workspace into the caller's Drive (`<email>/Chat uploads/<date>/`) and
 * return a chat attachment descriptor. The composer treats the result
 * exactly like a Drive pick, so the existing send → verify-by-id → runtime
 * staging pipeline delivers the file into the *current* chat's thread
 * workspace with no runtime changes.
 *
 * The copy itself — access check, exec read, R2 put — is
 * `copyWorkspaceFileIntoDrive`, shared with the preview's "Add to Drive"
 * (`/api/workspace/file/save-to-drive`); this route only decides where the
 * copy lands. Access model is identical to the workspace tree/preview
 * routes: 404 unless the caller may run the source agent, and non-admin
 * members can only lift files from the shared trees or their own
 * `users/<segment>/` subtree. The copy lands as a normal Drive object owned
 * by the caller — sharing it onward is then governed by Drive, not by the
 * source agent's workspace.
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
    agent?: unknown;
    path?: unknown;
    context?: unknown;
  } | null;
  const agentSlug = typeof body?.agent === "string" ? body.agent.trim() : "";
  const filePath = typeof body?.path === "string" ? body.path.trim() : "";
  if (!agentSlug) {
    return NextResponse.json(
      { error: "agent is required" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!filePath) {
    return NextResponse.json(
      { error: "path is required" },
      { status: 400, headers: NO_STORE },
    );
  }

  // Same landing spot as browser uploads from the requesting surface, so
  // copies show up where users already look for that surface's files
  // (`context: "feed"` = the feed composer's dedicated folder).
  const uploadsFolder =
    body?.context === "feed" ? FEED_UPLOADS_FOLDER_NAME : CHAT_UPLOADS_FOLDER_NAME;
  const fallback = `user-${tenant.userId.slice(0, 8)}`;
  const ownerSegment = safeFolderNameForUser(tenant.userEmail, fallback);
  let leaf;
  try {
    leaf = await ensureFolderPath({
      tenantId: tenant.tenantId,
      ownerUserId: tenant.userId,
      segments: [ownerSegment, uploadsFolder, uploadDateFolderName()],
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      { error: `failed to prepare chat uploads folder: ${message}` },
      { status: 500, headers: NO_STORE },
    );
  }

  const result = await copyWorkspaceFileIntoDrive({
    tenant: {
      tenantId: tenant.tenantId,
      userId: tenant.userId,
      userEmail: tenant.userEmail,
      role: tenant.role,
    },
    agentSlug,
    filePath,
    parentId: leaf.id,
  });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: NO_STORE },
    );
  }

  return NextResponse.json(
    {
      attachment: {
        driveObjectId: result.copy.objectId,
        filename: result.copy.filename,
        mimeType: result.copy.mimeType,
        sizeBytes: result.copy.sizeBytes,
      },
    },
    { status: 201, headers: NO_STORE },
  );
}
