import { NextResponse, type NextRequest } from "next/server";

import { parseAgentFileLinkReservation } from "@/lib/api/agent-file-links-core";
import { AgentFileLinkError, reserveAgentFileLink } from "@/lib/api/agent-file-links";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";

/**
 * POST /api/runtime/file-links
 *
 * Runtime-only (gateway secret). Step one of an agent file link
 * (docs/channels/file-links.md): reserve a pending row for an HTML page or
 * downloadable file the agent wrote and mint a presigned R2 PUT for its bytes.
 * The path's extension decides the content type and any expiry. The runtime
 * uploads, then calls /api/runtime/file-links/finalize.
 *
 * Body: { tenantId, agentSlug, path, sizeBytes, title?, channelPlatform? }
 * 200:  { linkId, uploadUrl, contentType }
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 10;

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function POST(request: NextRequest): Promise<Response> {
  const parsed = parseAgentFileLinkReservation(await request.json().catch(() => null));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400, headers: NO_STORE });
  if (!(await isRuntimeRequestAuthorized(request, parsed.tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  try {
    const { linkId, uploadUrl } = await reserveAgentFileLink(parsed);
    // The PUT must send exactly this Content-Type: it is part of the signature.
    return NextResponse.json({ linkId, uploadUrl, contentType: parsed.contentType }, { headers: NO_STORE });
  } catch (error) {
    if (!(error instanceof AgentFileLinkError)) console.error("[runtime/file-links]", error);
    const status = error instanceof AgentFileLinkError ? error.status : 503;
    const message = error instanceof AgentFileLinkError ? error.message : "Could not reserve the link. Try again.";
    return NextResponse.json({ error: message }, { status, headers: NO_STORE });
  }
}
