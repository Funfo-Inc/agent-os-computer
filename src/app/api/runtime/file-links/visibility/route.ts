import { NextResponse, type NextRequest } from "next/server";

import { parseAgentVisibilityChange } from "@/lib/api/agent-file-links-core";
import { AgentFileLinkError, setAgentFileLinkVisibility } from "@/lib/api/agent-file-links";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";

/**
 * POST /api/runtime/file-links/visibility
 *
 * Runtime-only (gateway secret). The agent makes one of its links public or
 * members-only again (docs/channels/file-links.md). Public needs the sender's
 * request: the runtime has already checked the quote against what the sender
 * wrote; this keeps it with the link.
 *
 * Body: { tenantId, linkId, visibility, publicRequest?: { quote, senderId } }
 * 200:  { visibility, viewPath }
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 10;

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function POST(request: NextRequest): Promise<Response> {
  const parsed = parseAgentVisibilityChange(await request.json().catch(() => null));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400, headers: NO_STORE });
  if (!(await isRuntimeRequestAuthorized(request, parsed.tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  try {
    const result = await setAgentFileLinkVisibility({
      tenantId: parsed.tenantId,
      linkId: parsed.linkId,
      visibility: parsed.visibility,
      actor: { kind: "agent", request: parsed.publicRequest },
    });
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (error) {
    if (!(error instanceof AgentFileLinkError)) console.error("[runtime/file-links/visibility]", error);
    const status = error instanceof AgentFileLinkError ? error.status : 503;
    const message = error instanceof AgentFileLinkError ? error.message : "Could not change who can open the link. Try again.";
    return NextResponse.json({ error: message }, { status, headers: NO_STORE });
  }
}
