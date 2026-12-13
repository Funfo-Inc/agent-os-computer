import type { NextRequest } from "next/server";

import { completeMcpOAuth, failMcpOAuth, peekMcpOAuthState } from "@/lib/serverless/mcp-oauth";
import { oauthCallbackGate, oauthCallbackUrl } from "@/lib/oauth/callback-gate";
import { oauthResultPage } from "@/lib/oauth/callback-rules";

/**
 * OAuth callback for MCP server connections (API lane). The MCP server's
 * authorization server redirects the user's browser here after consent. The
 * route is unauthenticated by design — the single-use, random `state` is the
 * credential, mapping back to exactly one in-flight `agent_mcp_servers` row.
 *
 * Responds with a tiny self-contained page: it notifies the opener (the
 * API-agent detail tab, which is also polling) and closes itself when it was
 * opened as a popup.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function html(ok: boolean, message: string): Response {
  return oauthResultPage({
    ok,
    title: ok ? "MCP server connected" : "MCP connection failed",
    message,
    messageType: "funfo:mcp-oauth",
  });
}

export async function GET(request: NextRequest): Promise<Response> {
  const url = await oauthCallbackUrl(request);
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  const providerError = url.searchParams.get("error");

  if (providerError) {
    const description = url.searchParams.get("error_description");
    const message = description ? `${providerError}: ${description}` : providerError;
    // Persist the refusal on the row before rendering it: this page closes
    // itself, so otherwise the reason would survive nowhere and the row would
    // sit at `pending` as if the user had simply never finished.
    if (state) await failMcpOAuth({ state, error: message });
    return html(false, message);
  }
  if (!state || !code) {
    return html(false, "Missing state or code in the callback.");
  }

  // Before the code is traded for a token: the link must be fresh, and the
  // browser must be the person who started it or say yes to what it connects.
  const peeked = await peekMcpOAuthState(state);
  const gate = await oauthCallbackGate({
    request,
    url,
    start: peeked?.start ?? null,
    providerLabel: peeked?.serverName ?? "this MCP server",
    messageType: "funfo:mcp-oauth",
  });
  if (gate) return gate;

  const result = await completeMcpOAuth({ state, code, origin: url.origin });
  if (!result.ok) return html(false, result.error);
  return html(true, `“${result.serverName}” is now authorized. Your agent can use its tools.`);
}

/** The confirmation page posts the provider's parameters back here. */
export async function POST(request: NextRequest): Promise<Response> {
  return GET(request);
}
