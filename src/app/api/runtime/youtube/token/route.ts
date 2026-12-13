import { NextResponse, type NextRequest } from "next/server";

import { resolveConnectionAgent } from "@/lib/agents/connection-scope";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { mintYoutubeAccessToken } from "@/lib/serverless/youtube-oauth";

/**
 * POST /api/runtime/youtube/token
 *
 * Runtime-only: a per-tenant runtime exchanges its gateway secret for the
 * calling agent's short-lived YouTube access token, which the `youtube_*`
 * tools use for one call and never store. The refresh token stays encrypted on
 * the control plane (same split as the gbp/gws/linkedin mints). Agent-only:
 * there is no member or agent computer-wide fallback, because the token IS the
 * channel the agent runs.
 *
 * Body: { tenantId: string, agentSlug: string }
 * 200:  { accessToken, expiresAt, channelId, channelTitle, email }
 * 404:  no connection (the agent shows the YouTube card: request_connection)
 * 409:  the connection needs reconnecting (revoked, wrong client, scope missing)
 * 502:  Google didn't answer the refresh — try again
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

export async function POST(request: NextRequest): Promise<Response> {
  const body = (await request.json().catch(() => null)) as
    | { tenantId?: unknown; agentSlug?: unknown }
    | null;
  const tenantId = typeof body?.tenantId === "string" ? body.tenantId : "";
  if (!UUID_RE.test(tenantId)) {
    return NextResponse.json({ error: "tenantId required" }, { status: 400, headers: NO_STORE });
  }
  const agentSlug =
    typeof body?.agentSlug === "string" && SLUG_RE.test(body.agentSlug) ? body.agentSlug : null;
  if (!agentSlug) {
    return NextResponse.json({ error: "agentSlug required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const agent = await resolveConnectionAgent(tenantId, agentSlug).catch(() => null);
  if (!agent) {
    return NextResponse.json(
      { error: "this agent has no YouTube connection" },
      { status: 404, headers: NO_STORE },
    );
  }
  const minted = await mintYoutubeAccessToken(tenantId, agent.id);
  if (!minted.ok) {
    return NextResponse.json({ error: minted.error }, { status: minted.status, headers: NO_STORE });
  }
  return NextResponse.json(
    {
      accessToken: minted.accessToken,
      expiresAt: minted.expiresAt,
      channelId: minted.channelId,
      channelTitle: minted.channelTitle,
      email: minted.email,
    },
    { headers: NO_STORE },
  );
}
