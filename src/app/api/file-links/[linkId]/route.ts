import { NextResponse, type NextRequest } from "next/server";

import { AgentFileLinkError, fileLinkAccess, memberSetFileLinkVisibility } from "@/lib/api/agent-file-links";
import { PUBLIC_FILE_NO_STORE, publicFileHeaders } from "@/lib/api/public-files-helpers";
import { getObjectIfExists } from "@/lib/r2/client";
import { supabaseServer } from "@/lib/supabase/server";

/**
 * /api/file-links/<linkId>  (docs/channels/file-links.md)
 *
 * GET: the bytes of an agent file link. A members-only link serves a
 * signed-in member of the agent computer that made it; a public one serves
 * anyone. Same sandbox headers as public snapshots: the page runs in an
 * opaque origin with no network, so its scripts can't reach the app or the
 * viewer's session. A non-member on a members-only link gets the same 404 as a
 * missing link, and a file link past its 30 days answers 410 to whoever may
 * open it.
 *
 * PATCH { visibility: "members" | "public" }: any member of the agent
 * computer changes who can open it. Same URL either way.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;

async function viewerId(): Promise<string | null> {
  const { data: { user } } = await (await supabaseServer()).auth.getUser();
  return user?.id ?? null;
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ linkId: string }> }): Promise<Response> {
  try {
    const access = await fileLinkAccess((await params).linkId, await viewerId());
    if (access.kind === "sign_in") return new Response("Sign in to open this page", { status: 401, headers: PUBLIC_FILE_NO_STORE });
    if (access.kind === "expired") return new Response("This link has expired", { status: 410, headers: PUBLIC_FILE_NO_STORE });
    if (access.kind !== "ok") return new Response("Not found", { status: 404, headers: PUBLIC_FILE_NO_STORE });
    const upstream = await getObjectIfExists(access.link.r2_key);
    if (!upstream) return new Response("Not found", { status: 404, headers: PUBLIC_FILE_NO_STORE });
    const headers = publicFileHeaders(access.link, request.nextUrl.searchParams.get("download") === "1");
    headers.set("Content-Length", String(access.link.size_bytes));
    // Stream through the access check; never redirect to a signed R2 URL,
    // which would keep working after the link goes back to members-only.
    return new Response(upstream.body, { headers });
  } catch (error) {
    console.error("[file-links] Read failed", error);
    return new Response("Page temporarily unavailable", { status: 503, headers: PUBLIC_FILE_NO_STORE });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ linkId: string }> }): Promise<Response> {
  const userId = await viewerId().catch(() => null);
  if (!userId) return NextResponse.json({ error: "Sign in first." }, { status: 401, headers: NO_STORE });
  const body = (await request.json().catch(() => null)) as { visibility?: unknown } | null;
  const visibility = body?.visibility;
  if (visibility !== "members" && visibility !== "public") {
    return NextResponse.json({ error: "visibility must be members or public" }, { status: 400, headers: NO_STORE });
  }
  try {
    const result = await memberSetFileLinkVisibility((await params).linkId, userId, visibility);
    return NextResponse.json({ visibility: result.visibility }, { headers: NO_STORE });
  } catch (error) {
    if (!(error instanceof AgentFileLinkError)) console.error("[file-links] Sharing change failed", error);
    const status = error instanceof AgentFileLinkError ? error.status : 503;
    const message = error instanceof AgentFileLinkError ? error.message : "Could not change who can open the link. Try again.";
    return NextResponse.json({ error: message }, { status, headers: NO_STORE });
  }
}
