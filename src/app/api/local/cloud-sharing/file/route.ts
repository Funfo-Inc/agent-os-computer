import type { NextRequest } from "next/server";

import { normalizePublicationPath, validPublicFileId } from "@/lib/api/public-files-helpers";
import { cloudSharingErrorResponse, macShareState, shareFromMac, sharedFileUrl, stopMacShare, type MacShareInfo } from "@/lib/local/cloud-sharing";
import { macOwner, NO_STORE } from "@/lib/local/cloud-sharing-route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 180;

function withUrl(publication: MacShareInfo | null) {
  return publication && { ...publication, url: sharedFileUrl(publication.publicId, publication.url) };
}

/**
 * Mac edition: one file's free share in Agent OS Cloud. GET: is it shared,
 * and how much of the account's allowance is used. POST shares it, PUT
 * updates its snapshot, DELETE stops sharing (both with the `publicId` it has).
 */
async function handle(request: NextRequest): Promise<Response> {
  const owner = await macOwner();
  if (!owner.ok) return owner.response;
  const body = request.method === "GET"
    ? Object.fromEntries(request.nextUrl.searchParams)
    : await request.json().catch(() => null) as Record<string, unknown> | null;
  const agent = typeof body?.agent === "string" ? body.agent : "";
  const path = normalizePublicationPath(body?.path);
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(agent) || !path) {
    return Response.json({ error: "Invalid file path." }, { status: 400, headers: NO_STORE });
  }
  const source = { agent, path };
  const publicId = typeof body?.publicId === "string" ? body.publicId : "";
  if ((request.method === "PUT" || request.method === "DELETE") && !validPublicFileId(publicId)) {
    return Response.json({ error: "Invalid public link." }, { status: 400, headers: NO_STORE });
  }
  try {
    if (request.method === "GET") {
      const state = await macShareState(source);
      return Response.json({ ...state, publication: withUrl(state.publication) }, { headers: NO_STORE });
    }
    if (request.method === "DELETE") {
      await stopMacShare(source, publicId);
      return Response.json({ publication: null }, { headers: NO_STORE });
    }
    const publication = await shareFromMac(owner.sharer, source, request.method === "PUT" ? publicId : undefined);
    return Response.json({ publication: withUrl(publication) }, { status: request.method === "POST" ? 201 : 200, headers: NO_STORE });
  } catch (error) {
    return cloudSharingErrorResponse(error, "Could not share a file");
  }
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
