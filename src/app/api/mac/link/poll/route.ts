import type { NextRequest } from "next/server";

import { macSharingErrorResponse, pollMacLink } from "@/lib/api/mac-sharing";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The Mac asks, every few seconds, whether the person approved. The token comes once. */
export async function POST(request: NextRequest): Promise<Response> {
  const body = await request.json().catch(() => null) as { deviceCode?: unknown } | null;
  try {
    return Response.json(await pollMacLink(body?.deviceCode), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return macSharingErrorResponse(error, "Could not answer a link poll");
  }
}
