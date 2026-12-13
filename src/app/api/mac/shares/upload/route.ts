import type { NextRequest } from "next/server";

import { macLinkFromHeader, macSharingErrorResponse, reserveAccountShareUpload } from "@/lib/api/mac-sharing";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Step one of sharing from a linked Mac: an address in cloud storage signed
 * for exactly this file's size and type. The Mac uploads there, then calls
 * POST /api/mac/shares to make the link.
 */
export async function POST(request: NextRequest): Promise<Response> {
  try {
    const link = await macLinkFromHeader(request.headers.get("authorization"));
    if (!link) return Response.json({ error: "This Mac is not linked." }, { status: 401, headers: { "Cache-Control": "no-store" } });
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    const reserved = await reserveAccountShareUpload(link, {
      source: body?.source, filename: body?.filename, sizeBytes: body?.sizeBytes, publicId: body?.publicId,
    });
    return Response.json(reserved, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return macSharingErrorResponse(error, "Could not reserve an upload");
  }
}
