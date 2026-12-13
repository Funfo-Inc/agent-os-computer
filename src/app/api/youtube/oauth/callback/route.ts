import type { NextRequest } from "next/server";

import { completeYoutubeOAuth, peekYoutubeOAuthState } from "@/lib/serverless/youtube-oauth";
import { oauthCallbackGate, oauthCallbackUrl } from "@/lib/oauth/callback-gate";
import { oauthResultPage } from "@/lib/oauth/callback-rules";

/**
 * OAuth callback for the per-agent YouTube connection. Google redirects here
 * after consent. Unauthenticated by design — the tenant + agent are carried in
 * the HMAC-signed `state`, which maps back to exactly one in-flight
 * `tenant_llm_oauth_creds` row. Runs first-party in a top-level popup.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function html(ok: boolean, message: string): Response {
  return oauthResultPage({
    ok,
    title: ok ? "YouTube connected" : "YouTube connection failed",
    message,
    messageType: "agent-os:youtube-oauth",
  });
}

export async function GET(request: NextRequest): Promise<Response> {
  const url = await oauthCallbackUrl(request);
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  const providerError = url.searchParams.get("error");

  if (providerError) {
    // `access_denied`: the person backed out of Google's consent screen.
    return html(false, providerError === "access_denied" ? "The sign-in was cancelled." : providerError);
  }
  if (!state || !code) return html(false, "Missing state or code in the callback.");


  // Before the code is traded for a token: the link must be fresh, and the
  // browser must be the person who started it or say yes to what it connects.
  const gate = await oauthCallbackGate({
    request,
    url,
    start: peekYoutubeOAuthState(state),
    providerLabel: "YouTube",
    messageType: "agent-os:youtube-oauth",
  });
  if (gate) return gate;

  const result = await completeYoutubeOAuth({ state, code });
  if (!result.ok) return html(false, result.error);
  return html(
    true,
    `${result.channelTitle ? `Connected to ${result.channelTitle}. ` : ""}The agent can now upload videos and answer comments on this channel — every upload, edit and reply waits for your approval first.`,
  );
}

/** The confirmation page posts the provider's parameters back here. */
export async function POST(request: NextRequest): Promise<Response> {
  return GET(request);
}
