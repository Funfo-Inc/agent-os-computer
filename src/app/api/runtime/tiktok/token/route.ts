import { NextResponse, type NextRequest } from "next/server";

import { resolveConnectionAgent } from "@/lib/agents/connection-scope";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { mintTiktokAccessToken } from "@/lib/serverless/tiktok-oauth";

/**
 * POST /api/runtime/tiktok/token
 *
 * Runtime-only: a per-tenant runtime exchanges its gateway secret for the
 * calling agent's short-lived TikTok access token, which the `tiktok_*` tools
 * use for one call and never store. The refresh token stays encrypted on the
 * control plane, where its rotation is serialized (tiktok-oauth.ts).
 * Agent-only: the token IS the account the agent posts to.
 *
 * Body: { tenantId: string, agentSlug: string }
 * 200:  { accessToken, expiresAt, openId, username, displayName }
 * 404:  no connection (the agent shows the TikTok card: request_connection)
 * 409:  the connection needs reconnecting (removed, expired, another app)
 * 502:  TikTok didn't answer the refresh, or it is in progress — try again
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

export async function POST(request: NextRequest): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { tenantId?: unknown; agentSlug?: unknown } | null;
  const tenantId = typeof body?.tenantId === "string" ? body.tenantId : "";
  if (!UUID_RE.test(tenantId)) {
    return NextResponse.json({ error: "tenantId required" }, { status: 400, headers: NO_STORE });
  }
  const agentSlug = typeof body?.agentSlug === "string" && SLUG_RE.test(body.agentSlug) ? body.agentSlug : null;
  if (!agentSlug) {
    return NextResponse.json({ error: "agentSlug required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const agent = await resolveConnectionAgent(tenantId, agentSlug).catch(() => null);
  if (!agent) {
    return NextResponse.json({ error: "this agent has no TikTok connection" }, { status: 404, headers: NO_STORE });
  }
  const minted = await mintTiktokAccessToken(tenantId, agent.id);
  if (!minted.ok) {
    return NextResponse.json({ error: minted.error }, { status: minted.status, headers: NO_STORE });
  }
  return NextResponse.json(
    {
      accessToken: minted.accessToken,
      expiresAt: minted.expiresAt,
      openId: minted.openId,
      username: minted.username,
      displayName: minted.displayName,
    },
    { headers: NO_STORE },
  );
}
