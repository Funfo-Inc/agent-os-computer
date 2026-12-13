import type { NextRequest } from "next/server";

import { isSharedCallbackGoogleAdsState } from "@/lib/serverless/google-ads-oauth";
import { isSharedCallbackGoogleAnalyticsState } from "@/lib/serverless/google-analytics-oauth";
import { completeGwsOAuth, peekGwsOAuthState } from "@/lib/serverless/gws-oauth";
import { oauthCallbackGate, oauthCallbackUrl } from "@/lib/oauth/callback-gate";
import { oauthResultPage } from "@/lib/oauth/callback-rules";
import { handleGoogleAdsOAuthCallback } from "@/lib/oauth/google-ads-callback";
import { handleGoogleAnalyticsOAuthCallback } from "@/lib/oauth/google-analytics-callback";

/**
 * OAuth callback for the per-agent Google Workspace connection. Google
 * redirects here after consent. Unauthenticated by design — the tenant + agent
 * are carried in the HMAC-signed `state`, which maps back to exactly one
 * in-flight `tenant_llm_oauth_creds` row. Runs first-party in a top-level popup.
 *
 * Also where a Google Ads or a Google Analytics & Search Console sign-in
 * through the agent computer's own Google app returns: the app lists this one
 * address for every lane. Such a state carries its lane's tag and is handed
 * over whole.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function html(ok: boolean, message: string): Response {
  return oauthResultPage({
    ok,
    title: ok ? "Google Workspace connected" : "Google Workspace connection failed",
    message,
    messageType: "funfo:gws-oauth",
  });
}

export async function GET(request: NextRequest): Promise<Response> {
  const url = await oauthCallbackUrl(request);
  const state = url.searchParams.get("state") ?? "";
  if (state && isSharedCallbackGoogleAdsState(state)) return handleGoogleAdsOAuthCallback(request, url);
  if (state && isSharedCallbackGoogleAnalyticsState(state)) {
    return handleGoogleAnalyticsOAuthCallback(request, url);
  }
  const code = url.searchParams.get("code") ?? "";
  const providerError = url.searchParams.get("error");

  if (providerError) {
    const description = url.searchParams.get("error_description");
    return html(false, description ? `${providerError}: ${description}` : providerError);
  }
  if (!state || !code) return html(false, "Missing state or code in the callback.");


  // Before the code is traded for a token: the link must be fresh, and the
  // browser must be the person who started it or say yes to what it connects.
  const gate = await oauthCallbackGate({
    request,
    url,
    start: peekGwsOAuthState(state),
    providerLabel: "Google Workspace",
    messageType: "funfo:gws-oauth",
  });
  if (gate) return gate;

  const result = await completeGwsOAuth({ state, code });
  if (!result.ok) return html(false, result.error);
  return html(
    true,
    "Your Google Workspace account is connected. The agent can now work with Gmail, Calendar, Drive and more on its behalf.",
  );
}

/** The confirmation page posts the provider's parameters back here. */
export async function POST(request: NextRequest): Promise<Response> {
  return GET(request);
}
