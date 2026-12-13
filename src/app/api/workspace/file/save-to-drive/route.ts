import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { assertParent } from "@/lib/drive/objects";
import { copyWorkspaceFileIntoDrive } from "@/lib/drive/workspace-file-copy";
import { scheduleDriveWatchNudge } from "@/lib/tasks/run-due-agent-tickets";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// The copy reads the file bytes out of the runtime over exec and re-uploads
// them to R2 — give large files room to make the round trip, with headroom
// for the post-response drive-watch nudge (which waits one settle window).
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/workspace/file/save-to-drive
 *   body: { agent: string, path: string, parentId?: string | null }
 *
 * "Add to Drive" from the workspace file preview: copy one file out of an
 * agent's workspace into a folder of the caller's Drive (`parentId`; null =
 * the Drive root). Unlike `/attach`, which files the copy under
 * `Chat uploads/<date>` on the composer's behalf, the destination here is
 * the user's explicit choice — so a copy dropped into a watched folder kicks
 * the drive-watch dispatcher exactly like a browser upload would.
 *
 * Access is the workspace-file rule (`copyWorkspaceFileIntoDrive`): 404
 * unless the caller may run the source agent, and scoped members can only
 * lift their own files. The destination must be a live folder the caller
 * owns — `assertParent`, the same check the upload routes apply.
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
    parentId?: unknown;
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
  const parentId =
    typeof body?.parentId === "string" && body.parentId.length > 0
      ? body.parentId
      : null;

  const parentCheck = await assertParent(tenant.tenantId, tenant.userId, parentId);
  if (!parentCheck.ok) {
    return NextResponse.json(
      { error: parentCheck.error },
      { status: parentCheck.status, headers: NO_STORE },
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
    parentId,
  });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: NO_STORE },
    );
  }

  // Snappy drive-watch path, same as a finalized browser upload: if the copy
  // landed in a watched folder, nudge the dispatcher after a settle window
  // instead of waiting for the next cron tick. Best-effort.
  scheduleDriveWatchNudge({
    tenantId: tenant.tenantId,
    folderId: parentId,
    origin: request.nextUrl.origin,
  });

  return NextResponse.json(
    {
      object: {
        id: result.copy.objectId,
        parentId: result.copy.parentId,
        filename: result.copy.filename,
        mimeType: result.copy.mimeType,
        sizeBytes: result.copy.sizeBytes,
      },
    },
    { status: 201, headers: NO_STORE },
  );
}
