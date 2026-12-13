import type { NextRequest } from "next/server";

import { completeLinkedinOAuth, peekLinkedinOAuthState } from "@/lib/serverless/linkedin-oauth";
import { oauthCallbackGate, oauthCallbackUrl } from "@/lib/oauth/callback-gate";
import { oauthResultPage } from "@/lib/oauth/callback-rules";

/**
 * OAuth callback for the per-agent LinkedIn connection. LinkedIn redirects
 * here after consent. Unauthenticated by design — the tenant + agent are
 * carried in the HMAC-signed `state`, which maps back to exactly one in-flight
 * `tenant_llm_oauth_creds` row. Runs first-party in a top-level popup.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function html(ok: boolean, message: string): Response {
  return oauthResultPage({
    ok,
    title: ok ? "LinkedIn connected" : "LinkedIn connection failed",
    message,
    messageType: "agent-os:linkedin-oauth",
  });
}

export async function GET(request: NextRequest): Promise<Response> {
  const url = await oauthCallbackUrl(request);
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  const providerError = url.searchParams.get("error");

  if (providerError) {
    // `user_cancelled_login` / `user_cancelled_authorize`: the person backed out.
    const description = url.searchParams.get("error_description");
    return html(false, description ? `${providerError}: ${description}` : providerError);
  }
  if (!state || !code) return html(false, "Missing state or code in the callback.");


  // Before the code is traded for a token: the link must be fresh, and the
  // browser must be the person who started it or say yes to what it connects.
  const gate = await oauthCallbackGate({
    request,
    url,
    start: peekLinkedinOAuthState(state),
    providerLabel: "LinkedIn",
    messageType: "agent-os:linkedin-oauth",
  });
  if (gate) return gate;

  const result = await completeLinkedinOAuth({ state, code });
  if (!result.ok) return html(false, result.error);
  return html(
    true,
    `${result.name ? `Signed in as ${result.name}. ` : ""}The agent can now post on LinkedIn as you — every post waits for your approval first. LinkedIn asks you to reconnect every 60 days.`,
  );
}

/** The confirmation page posts the provider's parameters back here. */
export async function POST(request: NextRequest): Promise<Response> {
  return GET(request);
}
