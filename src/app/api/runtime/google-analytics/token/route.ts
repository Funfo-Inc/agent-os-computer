import { NextResponse, type NextRequest } from "next/server";

import { resolveConnectionAgent } from "@/lib/agents/connection-scope";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { GOOGLE_ANALYTICS_APIS } from "@/lib/connections/google-own-app";
import { mintGoogleAnalyticsAccessToken } from "@/lib/serverless/google-analytics-oauth";
import { ownGoogleAppHint } from "@/lib/serverless/google-own-app";

/**
 * POST /api/runtime/google-analytics/token
 *
 * Runtime-only: an agent computer exchanges its gateway secret for the calling
 * agent's short-lived Google access token, which the `google_analytics_*` and
 * `search_console_*` tools use for one call and never store. The refresh
 * token stays encrypted on the control plane. Agent-only: there is no member
 * or agent computer-wide fallback (docs/security/connection-fallback.md).
 *
 * Body: { tenantId: string, agentSlug: string }
 * 200:  { accessToken, expiresAt, email, analytics, searchConsole } — the last
 *       two say which permissions the person kept ticked at sign-in
 * 404:  no connection; 409: it needs reconnecting. Both carry `googleApp`
 *       ("missing" | "saved"): without the agent computer's own Google app,
 *       connecting starts with making one (the `google-app-setup` skill);
 *       with one it is a single sign-in, and `enableApisUrl` opens the page
 *       that turns the three APIs on in that app's project first (an app made
 *       for another Google agent never did; since 2026-12-04). Left out when
 *       the lookup fails.
 * 502:  Google didn't answer the refresh — try again
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

async function refusal(tenantId: string, error: string, status: number): Promise<Response> {
  const hint =
    status === 404 || status === 409
      ? await ownGoogleAppHint(tenantId, GOOGLE_ANALYTICS_APIS).catch(() => undefined)
      : undefined;
  return NextResponse.json({ error, ...hint }, { status, headers: NO_STORE });
}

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
  if (!agent) return refusal(tenantId, "this agent has no Google Analytics connection", 404);
  const minted = await mintGoogleAnalyticsAccessToken(tenantId, agent.id);
  if (!minted.ok) return refusal(tenantId, minted.error, minted.status);
  return NextResponse.json(
    {
      accessToken: minted.accessToken,
      expiresAt: minted.expiresAt,
      email: minted.email,
      analytics: minted.analytics,
      searchConsole: minted.searchConsole,
    },
    { headers: NO_STORE },
  );
}
