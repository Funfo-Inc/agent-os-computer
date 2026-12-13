import type { NextRequest } from "next/server";

import { oauthCallbackUrl } from "@/lib/oauth/callback-gate";
import { handleGoogleAdsOAuthCallback } from "@/lib/oauth/google-ads-callback";

/**
 * OAuth callback for the per-agent Google Ads connection, for sign-ins started
 * before 2026-11-25 (the old clients list this address). New sign-ins go
 * through the agent computer's own Google app and return to the Google
 * Workspace lane's address instead; both end in `handleGoogleAdsOAuthCallback`.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  return handleGoogleAdsOAuthCallback(request, await oauthCallbackUrl(request));
}

/** The confirmation page posts the provider's parameters back here. */
export async function POST(request: NextRequest): Promise<Response> {
  return GET(request);
}
