import { NextResponse } from "next/server";

import { resolveAuthedUser } from "@/lib/api/current-tenant";
import { getLatestRuntimeImage } from "@/lib/api/runtime-images";
import { NO_STORE_HEADERS, jsonError } from "@/lib/api/tenant-route-guard";
import { recentReleaseHistory } from "@/lib/release-history-window";
import { agentOsReleaseHistory } from "@/lib/release-notes";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

export async function GET() {
  if (!await resolveAuthedUser()) return jsonError("unauthenticated", 401);
  try {
    const latest = await getLatestRuntimeImage();
    // Global product information: no tenant data, provisioning, or provider
    // requests. Computer notes wait until the image is registered, even if
    // its catalog entry has already landed with the app deploy. Only the
    // recent part the dialog shows is sent.
    const releases = recentReleaseHistory(agentOsReleaseHistory(latest?.image_ref ?? null));
    return NextResponse.json({ releases }, { headers: NO_STORE_HEADERS });
  } catch {
    return jsonError("Release notes could not be loaded. Please try again.", 503);
  }
}
