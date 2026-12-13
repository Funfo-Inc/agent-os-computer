import type { NextRequest } from "next/server";

import { closeMacRemote, openMacRemote } from "@/lib/api/mac-remote";
import { macLinkFromHeader, macSharingErrorResponse, type MacLink } from "@/lib/api/mac-sharing";

/**
 * /api/mac/remote: a linked Mac's address and tunnel, for using it from other
 * devices (docs/plans/mac-remote-access.md, step 3). Asked by the Mac app
 * with its link (`Authorization: Bearer <token>`), never by a browser.
 *
 *   POST   { macName }   { address, token }: the tunnel's key, for the Mac to run it
 *   DELETE               the address and the tunnel are deleted
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;

async function withLink(request: NextRequest, label: string, act: (link: MacLink) => Promise<Response>): Promise<Response> {
  try {
    const link = await macLinkFromHeader(request.headers.get("authorization"));
    if (!link) return Response.json({ error: "This Mac is not linked." }, { status: 401, headers: NO_STORE });
    return await act(link);
  } catch (error) {
    return macSharingErrorResponse(error, label);
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  return withLink(request, "Could not open a Mac to other devices", async (link) => {
    const body = (await request.json().catch(() => null)) as { macName?: unknown } | null;
    return Response.json(await openMacRemote(link, { macName: body?.macName }), { headers: NO_STORE });
  });
}

export async function DELETE(request: NextRequest): Promise<Response> {
  return withLink(request, "Could not close a Mac to other devices", async (link) => {
    await closeMacRemote(link);
    return Response.json({ ok: true }, { headers: NO_STORE });
  });
}
