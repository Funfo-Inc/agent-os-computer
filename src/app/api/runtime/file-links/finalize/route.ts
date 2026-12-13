import { NextResponse, type NextRequest } from "next/server";

import { AgentFileLinkError, finalizeAgentFileLink } from "@/lib/api/agent-file-links";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";

/**
 * POST /api/runtime/file-links/finalize
 *
 * Runtime-only (gateway secret). Step two of an agent file link: after the
 * runtime PUT the bytes, check their size against the reservation and make the
 * link live. Returns the member page path; the runtime prefixes its app URL.
 *
 * Body: { tenantId, linkId }
 * 200:  { viewPath, expiresAt? }  (`expiresAt` on a downloadable file's link)
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 10;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { tenantId?: unknown; linkId?: unknown } | null;
  const tenantId = typeof body?.tenantId === "string" ? body.tenantId : "";
  const linkId = typeof body?.linkId === "string" ? body.linkId : "";
  if (!UUID_RE.test(tenantId) || !linkId) {
    return NextResponse.json({ error: "tenantId and linkId required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  try {
    return NextResponse.json(await finalizeAgentFileLink(tenantId, linkId), { headers: NO_STORE });
  } catch (error) {
    if (!(error instanceof AgentFileLinkError)) console.error("[runtime/file-links/finalize]", error);
    const status = error instanceof AgentFileLinkError ? error.status : 503;
    const message = error instanceof AgentFileLinkError ? error.message : "Could not finalize the link. Try again.";
    return NextResponse.json({ error: message }, { status, headers: NO_STORE });
  }
}
