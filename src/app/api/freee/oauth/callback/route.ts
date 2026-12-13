import type { NextRequest } from "next/server";

import { completeFreeeOAuth, peekFreeeOAuthState } from "@/lib/serverless/freee-oauth";
import { oauthCallbackGate, oauthCallbackUrl } from "@/lib/oauth/callback-gate";
import { oauthResultPage } from "@/lib/oauth/callback-rules";

/**
 * OAuth callback for the freee REST connection. freee's authorization server
 * (accounts.secure.freee.co.jp) redirects here after consent. Unauthenticated
 * by design — the tenant is carried in the HMAC-signed `state`, which also maps
 * back to exactly one in-flight `tenant_llm_oauth_creds` row.
 *
 * Renders a tiny page that notifies the opener (the settings tab, which polls)
 * and closes itself when opened as a popup.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function html(ok: boolean, message: string): Response {
  return oauthResultPage({
    ok,
    title: ok ? "freee connected" : "freee connection failed",
    message,
    messageType: "funfo:freee-oauth",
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
    start: peekFreeeOAuthState(state),
    providerLabel: "freee",
    messageType: "funfo:freee-oauth",
  });
  if (gate) return gate;

  const result = await completeFreeeOAuth({ state, code });
  if (!result.ok) return html(false, result.error);
  return html(true, "Your freee account is connected. Agents can now upload receipts.");
}

/** The confirmation page posts the provider's parameters back here. */
export async function POST(request: NextRequest): Promise<Response> {
  return GET(request);
}
