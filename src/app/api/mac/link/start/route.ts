import type { NextRequest } from "next/server";

import { macSharingErrorResponse, startMacLink } from "@/lib/api/mac-sharing";
import { requesterHash } from "@/lib/api/mac-sharing-helpers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * A Mac asks to be linked to an Agent OS Cloud account (free sharing,
 * `src/lib/api/mac-sharing.ts`). It gets a device code to keep and the page
 * to open; nothing is linked until a signed-in person approves there.
 */
export async function POST(request: NextRequest): Promise<Response> {
  const body = await request.json().catch(() => null) as { macId?: unknown; macName?: unknown } | null;
  try {
    // Vercel puts the caller's own address first. Keyed with a server secret
    // (any will do; this one is always set), so the hash doesn't give the address back.
    const address = request.headers.get("x-forwarded-for")?.split(",")[0] ?? "";
    const requester = requesterHash(address, process.env.SUPABASE_SERVICE_ROLE_KEY ?? "");
    const started = await startMacLink({ macId: body?.macId, macName: body?.macName, origin: request.nextUrl.origin, requester });
    return Response.json(started, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return macSharingErrorResponse(error, "Could not start a link");
  }
}
