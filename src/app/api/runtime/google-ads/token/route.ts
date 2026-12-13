import { NextResponse, type NextRequest } from "next/server";

import { resolveConnectionAgent } from "@/lib/agents/connection-scope";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { mintGoogleAdsAccessToken } from "@/lib/serverless/google-ads-oauth";

/**
 * POST /api/runtime/google-ads/token
 *
 * Runtime-only: a per-tenant runtime exchanges its gateway secret for a
 * short-lived Google Ads access token. The Google Ads TOOLS do not call this —
 * they go through `/api/runtime/google-ads/api`, which mints internally and
 * adds the platform developer token — this route exists as the lane's live
 * connection probe (`LANE_TOKEN_PATHS` in the runtime's auth-requirements). The refresh
 * token stays in the control plane (same split as the codex/freee/gbp/MCP
 * token mints).
 *
 * Body: { tenantId: string, agentSlug?: string, ownerUserId?: string }
 * 200:  { accessToken, expiresAt: number | null }
 * 404:  no connection at all (the agent should point the user at the
 *       "Connect Google Ads" card)
 * 409:  the Google Ads connection needs to be reconnected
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
    | { tenantId?: unknown; agentSlug?: unknown; ownerUserId?: unknown }
    | null;
  const tenantId = typeof body?.tenantId === "string" ? body.tenantId : "";
  if (!UUID_RE.test(tenantId)) {
    return NextResponse.json({ error: "tenantId required" }, { status: 400, headers: NO_STORE });
  }
  const ownerUserId =
    typeof body?.ownerUserId === "string" && UUID_RE.test(body.ownerUserId)
      ? body.ownerUserId
      : null;
  const agentSlug =
    typeof body?.agentSlug === "string" && SLUG_RE.test(body.agentSlug) ? body.agentSlug : null;
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  // Unknown/deleted slug ⇒ no agent row ⇒ the mint's member fallback applies.
  const agentId = agentSlug
    ? await resolveConnectionAgent(tenantId, agentSlug)
        .then((agent) => agent?.id ?? null)
        .catch(() => null)
    : null;
  const minted = await mintGoogleAdsAccessToken(tenantId, { agentId, ownerUserId });
  if (!minted.ok) {
    return NextResponse.json({ error: minted.error }, { status: minted.status, headers: NO_STORE });
  }
  return NextResponse.json(
    { accessToken: minted.accessToken, expiresAt: minted.expiresAt },
    { headers: NO_STORE },
  );
}
