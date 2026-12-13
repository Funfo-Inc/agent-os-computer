import "server-only";

import type { NextRequest } from "next/server";

import { completeGoogleAdsOAuth, peekGoogleAdsOAuthState } from "@/lib/serverless/google-ads-oauth";

import { oauthCallbackGate } from "./callback-gate";
import { oauthResultPage } from "./callback-rules";

/**
 * The end of a Google Ads sign-in, wherever Google returned it: the lane's own
 * address (`/api/google-ads/oauth/callback`, flows started before 2026-11-25)
 * or the Google Workspace lane's (`/api/gws/oauth/callback`), which every new
 * one uses, because that is the one address the agent computer's own Google
 * app lists for both lanes (docs/integrations/google-ads.md). The Workspace
 * route hands over a state this lane tagged (`isSharedCallbackGoogleAdsState`).
 *
 * Unauthenticated by design — the tenant + agent are carried in the
 * HMAC-signed `state`, which maps back to exactly one in-flight
 * `tenant_llm_oauth_creds` row. Runs first-party in a top-level popup, and
 * answers with the Google Ads message type so the card that opened it hears.
 */

const MESSAGE_TYPE = "funfo:google-ads-oauth";

function html(ok: boolean, message: string): Response {
  return oauthResultPage({
    ok,
    title: ok ? "Google Ads connected" : "Google Ads connection failed",
    message,
    messageType: MESSAGE_TYPE,
  });
}

export async function handleGoogleAdsOAuthCallback(request: NextRequest, url: URL): Promise<Response> {
  const state = url.searchParams.get("state") ?? "";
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
    start: peekGoogleAdsOAuthState(state),
    providerLabel: "Google Ads",
    messageType: MESSAGE_TYPE,
  });
  if (gate) return gate;

  const result = await completeGoogleAdsOAuth({ state, code });
  if (!result.ok) return html(false, result.error);
  return html(
    true,
    "Your Google Ads account is connected. The agent can now read campaigns, performance reports and recommendations, and make the changes you confirm in chat.",
  );
}
