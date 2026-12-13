import type { NextRequest } from "next/server";

import { mfExpenseAuthorizeError } from "@/lib/connections/mf-expense-token";
import { completeMfExpenseOAuth, peekMfExpenseOAuthState } from "@/lib/serverless/mf-expense-oauth";
import { oauthCallbackGate, oauthCallbackUrl } from "@/lib/oauth/callback-gate";
import { oauthResultPage } from "@/lib/oauth/callback-rules";

/**
 * OAuth callback for the per-agent Money Forward クラウド経費 connection. Cloud
 * Expense redirects here after consent — this URL is what the customer pastes
 * as their app's Redirect URI. Unauthenticated by design: the tenant + agent
 * are carried in the HMAC-signed `state`, which maps back to exactly one
 * in-flight `tenant_llm_oauth_creds` row. Runs first-party in a top-level popup.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function html(ok: boolean, message: string): Response {
  return oauthResultPage({
    ok,
    title: ok ? "Money Forward クラウド経費 connected" : "Money Forward クラウド経費 connection failed",
    message,
    messageType: "agent-os:mf-expense-oauth",
    failedCloseMs: 8000,
  });
}

export async function GET(request: NextRequest): Promise<Response> {
  const url = await oauthCallbackUrl(request);
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  const providerError = url.searchParams.get("error");

  if (providerError) {
    return html(false, mfExpenseAuthorizeError(providerError, url.searchParams.get("error_description")));
  }
  if (!state || !code) return html(false, "Missing state or code in the callback.");


  // Before the code is traded for a token: the link must be fresh, and the
  // browser must be the person who started it or say yes to what it connects.
  const gate = await oauthCallbackGate({
    request,
    url,
    start: peekMfExpenseOAuthState(state),
    providerLabel: "Money Forward クラウド経費",
    messageType: "agent-os:mf-expense-oauth",
  });
  if (gate) return gate;

  const result = await completeMfExpenseOAuth({ state, code });
  if (!result.ok) return html(false, result.error);
  return html(
    true,
    `${result.identity ? `Signed in as ${result.identity}. ` : ""}The agent can now work with Cloud Expense as you — every change waits for your approval first.`,
  );
}

/** The confirmation page posts the provider's parameters back here. */
export async function POST(request: NextRequest): Promise<Response> {
  return GET(request);
}
