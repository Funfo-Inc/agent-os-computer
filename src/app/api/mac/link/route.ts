import type { NextRequest } from "next/server";

import { closeMacRemote } from "@/lib/api/mac-remote";
import { macLinkFromHeader, macLinkInfo, macSharingErrorResponse, unlinkMac } from "@/lib/api/mac-sharing";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UNLINKED = () => Response.json({ error: "This Mac is not linked." }, { status: 401, headers: NO_STORE });

/** A linked Mac: which account it shares as, and how much of the 1 GB is used. */
export async function GET(request: NextRequest): Promise<Response> {
  try {
    const link = await macLinkFromHeader(request.headers.get("authorization"));
    if (!link) return UNLINKED();
    return Response.json(await macLinkInfo(link), { headers: NO_STORE });
  } catch (error) {
    return macSharingErrorResponse(error, "Could not read a link");
  }
}

/**
 * Unlink this Mac. Its shares stay up: they belong to the account. Its address
 * for other devices goes (the token that asks for it is gone with the link).
 */
export async function DELETE(request: NextRequest): Promise<Response> {
  try {
    const link = await macLinkFromHeader(request.headers.get("authorization"));
    if (!link) return UNLINKED();
    await closeMacRemote(link).catch((error) => console.error("[mac-link] close remote on unlink", error));
    await unlinkMac(link);
    return Response.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    return macSharingErrorResponse(error, "Could not unlink");
  }
}
