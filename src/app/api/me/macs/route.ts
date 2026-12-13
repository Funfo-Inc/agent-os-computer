import { listMacs } from "@/lib/api/mac-remote";
import { macSharingErrorResponse } from "@/lib/api/mac-sharing";
import { supabaseServer } from "@/lib/supabase/server";

/**
 * GET /api/me/macs: the signed-in person's Macs that can be used from other
 * devices, for the computer menu: name, address, online now or not
 * (docs/plans/mac-remote-access.md, step 3). Opening one goes to the Mac's
 * own address, where the Mac asks to approve a new browser.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function GET(): Promise<Response> {
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return Response.json({ error: "unauthenticated" }, { status: 401, headers: NO_STORE });
  try {
    return Response.json({ macs: await listMacs(user.id) }, { headers: NO_STORE });
  } catch (error) {
    return macSharingErrorResponse(error, "Could not list Macs");
  }
}
