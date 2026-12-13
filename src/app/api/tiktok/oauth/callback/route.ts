import type { NextRequest } from "next/server";

import { completeTiktokOAuth, peekTiktokOAuthState } from "@/lib/serverless/tiktok-oauth";
import { oauthCallbackGate, oauthCallbackUrl } from "@/lib/oauth/callback-gate";
import { oauthResultPage } from "@/lib/oauth/callback-rules";

/**
 * OAuth callback for the per-agent TikTok connection. TikTok redirects here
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
    title: ok ? "TikTok connected" : "TikTok connection failed",
    message,
    messageType: "agent-os:tiktok-oauth",
  });
}

export async function GET(request: NextRequest): Promise<Response> {
  const url = await oauthCallbackUrl(request);
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  const providerError = url.searchParams.get("error");

  if (providerError) {
    // `access_denied`: the person backed out of TikTok's consent screen.
    return html(
      false,
      providerError === "access_denied"
        ? "The sign-in was cancelled."
        : url.searchParams.get("error_description") ?? providerError,
    );
  }
  if (!state || !code) return html(false, "Missing state or code in the callback.");


  // Before the code is traded for a token: the link must be fresh, and the
  // browser must be the person who started it or say yes to what it connects.
  const gate = await oauthCallbackGate({
    request,
    url,
    start: peekTiktokOAuthState(state),
    providerLabel: "TikTok",
    messageType: "agent-os:tiktok-oauth",
  });
  if (gate) return gate;

  const result = await completeTiktokOAuth({ state, code });
  if (!result.ok) return html(false, result.error);
  return html(
    true,
    `${result.account ? `Connected to ${result.account}. ` : ""}The agent can now prepare posts for this account. The agent gives you a separate posting form to preview and publish the video.`,
  );
}

/** The confirmation page posts the provider's parameters back here. */
export async function POST(request: NextRequest): Promise<Response> {
  return GET(request);
}
