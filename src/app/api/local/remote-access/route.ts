import type { NextRequest } from "next/server";

import { cloudSharingErrorResponse } from "@/lib/local/cloud-sharing";
import { macOwner, NO_STORE } from "@/lib/local/cloud-sharing-route";
import {
  remoteAccessState,
  removeRemoteDevice,
  turnOffRemoteAccess,
  turnOnRemoteAccess,
} from "@/lib/local/remote-access";

/**
 * /api/local/remote-access: using this Mac from other devices, in Settings
 * (docs/plans/mac-remote-access.md, step 3). The Mac app only, its owner only.
 *
 *   GET                                   on or off, the address, the approved browsers
 *   POST { action: "on" }                 asks on the Mac, then the cloud; waits for the answer
 *   POST { action: "off" }                off at once
 *   POST { action: "remove", id }         one browser loses access
 *
 * Turning on is decided on the Mac itself, in the app (src/lib/local/remote-access.ts):
 * anything inside the VM can reach this route signed in as the owner.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// "on" waits for the person to answer on the Mac (two minutes at most).
export const maxDuration = 180;

/**
 * Asked by the app's own page, not by a page of another site or a file opened
 * in a sandbox. A browser too old to say leaves the Origin check.
 */
function fromThePage(request: NextRequest): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.get("host");
  } catch {
    return false;
  }
}

export async function GET(): Promise<Response> {
  const owner = await macOwner();
  if (!owner.ok) return owner.response;
  try {
    return Response.json(await remoteAccessState(), { headers: NO_STORE });
  } catch (error) {
    return cloudSharingErrorResponse(error, "Could not read remote access");
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const owner = await macOwner();
  if (!owner.ok) return owner.response;
  if (!fromThePage(request)) return Response.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  const body = (await request.json().catch(() => null)) as { action?: unknown; id?: unknown } | null;
  try {
    switch (body?.action) {
      case "on":
        return Response.json(await turnOnRemoteAccess(), { headers: NO_STORE });
      case "off":
        return Response.json(await turnOffRemoteAccess(), { headers: NO_STORE });
      case "remove":
        if (typeof body.id !== "string") return Response.json({ error: "Which browser?" }, { status: 400, headers: NO_STORE });
        return Response.json(await removeRemoteDevice(body.id), { headers: NO_STORE });
      default:
        return Response.json({ error: "unknown action" }, { status: 400, headers: NO_STORE });
    }
  } catch (error) {
    return cloudSharingErrorResponse(error, "Could not change remote access");
  }
}
