import { NextResponse, type NextRequest } from "next/server";
import { currentTenant } from "@/lib/api/current-tenant";
import { ownerWorkspaceSegments } from "@/lib/api/workspace-file-paths";
import { canPublishFilePath, normalizePublicationPath, validPublicFileId } from "@/lib/api/public-files-helpers";
import { FilePublicationError, filePublicationInfo, ownedFilePublication, publishWorkspaceFile, unpublishWorkspaceFile } from "@/lib/api/public-files";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const headers = { "Cache-Control": "no-store" };

async function handle(request: NextRequest): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers });
  const body = request.method === "GET"
    ? Object.fromEntries(request.nextUrl.searchParams)
    : await request.json().catch(() => null);
  const agent = typeof body?.agent === "string" ? body.agent : "";
  const path = normalizePublicationPath(body?.path);
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(agent) || !path) {
    return NextResponse.json({ error: "Invalid file path." }, { status: 400, headers });
  }
  const source = { agent, path };
  try {
    if (request.method === "GET") {
      const publication = await ownedFilePublication(tenant, source);
      return NextResponse.json({
        publication: filePublicationInfo(publication),
        canPublish: canPublishFilePath(path, ownerWorkspaceSegments(tenant.userId, tenant.userEmail)),
      }, { headers });
    }
    if (request.method !== "POST" && (typeof body.publicId !== "string" || !validPublicFileId(body.publicId))) {
      return NextResponse.json({ error: "Invalid public link." }, { status: 400, headers });
    }
    if (request.method === "DELETE") {
      await unpublishWorkspaceFile(tenant, source, body.publicId);
      return NextResponse.json({ publication: null }, { headers });
    }
    const publication = await publishWorkspaceFile(tenant, source, request.method === "PUT" ? body.publicId : undefined);
    return NextResponse.json({ publication: filePublicationInfo(publication) }, { status: request.method === "POST" ? 201 : 200, headers });
  } catch (error) {
    if (!(error instanceof FilePublicationError)) console.error("[file-share]", error);
    return NextResponse.json({ error: error instanceof FilePublicationError ? error.message : "File sharing is temporarily unavailable." },
      { status: error instanceof FilePublicationError ? error.status : 503, headers });
  }
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
