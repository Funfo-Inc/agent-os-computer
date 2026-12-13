import "server-only";

import type { NextRequest } from "next/server";

import {
  completeGoogleAnalyticsOAuth,
  peekGoogleAnalyticsOAuthState,
} from "@/lib/serverless/google-analytics-oauth";

import { oauthCallbackGate } from "./callback-gate";
import { oauthResultPage } from "./callback-rules";

/**
 * The end of a Google Analytics & Search Console sign-in. Google returns it to
 * the Google Workspace lane's address (`/api/gws/oauth/callback`), the one the
 * agent computer's own Google app lists for every lane, and that route hands
 * over a state this lane tagged (`isSharedCallbackGoogleAnalyticsState`).
 *
 * Unauthenticated by design: the tenant and agent ride in the HMAC-signed
 * `state`, which maps back to exactly one in-flight `tenant_llm_oauth_creds`
 * row. Answers with this lane's message type so the card that opened the
 * popup hears.
 */

const MESSAGE_TYPE = "agent-os:google-analytics-oauth";

function html(ok: boolean, message: string): Response {
  return oauthResultPage({
    ok,
    title: ok ? "Google Analytics connected" : "Google Analytics connection failed",
    message,
    messageType: MESSAGE_TYPE,
  });
}

export async function handleGoogleAnalyticsOAuthCallback(request: NextRequest, url: URL): Promise<Response> {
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
    start: peekGoogleAnalyticsOAuthState(state),
    providerLabel: "Google Analytics",
    messageType: MESSAGE_TYPE,
  });
  if (gate) return gate;

  const result = await completeGoogleAnalyticsOAuth({ state, code });
  if (!result.ok) return html(false, result.error);
  const parts =
    result.analytics && result.searchConsole
      ? "Google Analytics reports and Search Console data"
      : result.analytics
        ? "Google Analytics reports (Search Console was left unticked, so reconnect to add it)"
        : "Search Console data (Google Analytics was left unticked, so reconnect to add it)";
  return html(true, `Your Google account is connected. The agent can now read ${parts}.`);
}
