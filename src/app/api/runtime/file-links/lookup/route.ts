import { NextResponse, type NextRequest } from "next/server";

import { AgentFileLinkError, lookupAgentFileLink } from "@/lib/api/agent-file-links";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";

/**
 * POST /api/runtime/file-links/lookup
 *
 * Runtime-only (gateway secret). Which agent made a link and from which file,
 * so `html_link_visibility` can refuse a link another agent made, or one from
 * another person's or conversation's files, before changing who can open it
 * (docs/channels/file-links.md).
 *
 * Body: { tenantId, linkId }
 * 200:  { agentSlug, path, visibility, viewPath }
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
    const link = await lookupAgentFileLink(tenantId, linkId);
    if (!link) return NextResponse.json({ error: "Link not found." }, { status: 404, headers: NO_STORE });
    return NextResponse.json(link, { headers: NO_STORE });
  } catch (error) {
    if (!(error instanceof AgentFileLinkError)) console.error("[runtime/file-links/lookup]", error);
    return NextResponse.json({ error: "Links are temporarily unavailable." }, { status: 503, headers: NO_STORE });
  }
}
