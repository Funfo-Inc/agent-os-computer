import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { mintCodexAccessToken } from "@/lib/serverless/codex-oauth";
import { parseCodexTokenUse } from "@/lib/serverless/codex-token-source";

/**
 * POST /api/runtime/llm-oauth/token
 *
 * Runtime-only: a per-tenant runtime exchanges its gateway secret for a
 * short-lived access token of the tenant's BYO ChatGPT (Codex) subscription,
 * plus the `chatgpt-account-id` it must send as a header. The refresh token
 * stays in the control plane (same split as /api/runtime/mcp-oauth/token); a
 * compromised runtime can only mint fresh access tokens while its gateway
 * secret is valid.
 *
 * Body: { tenantId: string, use?: "codex-cli" }
 * 200:  { accessToken, accountId, expiresAt: number | null }
 * 404:  nothing is connected
 * 409:  the subscription needs to be reconnected (UI shows "Reconnect")
 *
 * `use: "codex-cli"` is `codex_pull_token` asking for the `codex` CLI a coding
 * agent runs (agent computer 0.313.0); without it the token is for a `codex/*`
 * model. In the Mac app the CLI gets the sign-in of the Codex on that Mac even
 * with no connection, and a 404 or 409 then carries `advice`: what the agent
 * should tell the person (`@/lib/serverless/codex-token-source`).
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { tenantId?: unknown; use?: unknown } | null;
  const tenantId = typeof body?.tenantId === "string" ? body.tenantId : "";
  if (!UUID_RE.test(tenantId)) {
    return NextResponse.json({ error: "tenantId required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const minted = await mintCodexAccessToken(tenantId, { use: parseCodexTokenUse(body?.use) });
  if (!minted.ok) {
    return NextResponse.json(
      { error: minted.error, ...(minted.advice ? { advice: minted.advice } : {}) },
      { status: minted.status, headers: NO_STORE },
    );
  }
  return NextResponse.json(
    { accessToken: minted.accessToken, accountId: minted.accountId, expiresAt: minted.expiresAt },
    { headers: NO_STORE },
  );
}
