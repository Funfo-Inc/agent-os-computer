import type { NextRequest } from "next/server";

import { completeGbpOAuth, peekGbpOAuthState } from "@/lib/serverless/gbp-oauth";
import { oauthCallbackGate, oauthCallbackUrl } from "@/lib/oauth/callback-gate";
import { oauthResultPage } from "@/lib/oauth/callback-rules";

/**
 * OAuth callback for the per-member Google Business Profile connection. Google
 * redirects here after consent. Unauthenticated by design — the tenant + owner
 * are carried in the HMAC-signed `state`, which maps back to exactly one
 * in-flight `tenant_llm_oauth_creds` row. Runs first-party in a top-level popup.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function html(ok: boolean, message: string): Response {
  return oauthResultPage({
    ok,
    title: ok ? "Google Business Profile connected" : "Google Business Profile connection failed",
    message,
    messageType: "funfo:gbp-oauth",
  });
}

export async function GET(request: NextRequest): Promise<Response> {
  const url = await oauthCallbackUrl(request);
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
    start: peekGbpOAuthState(state),
    providerLabel: "Google Business Profile",
    messageType: "funfo:gbp-oauth",
  });
  if (gate) return gate;

  const result = await completeGbpOAuth({ state, code });
  if (!result.ok) return html(false, result.error);
  return html(true, "Your Google Business Profile is connected. The Reviews agent can now read this store's reviews.");
}

/** The confirmation page posts the provider's parameters back here. */
export async function POST(request: NextRequest): Promise<Response> {
  return GET(request);
}
