import { NextResponse, type NextRequest } from "next/server";

import { resolveConnectionAgent } from "@/lib/agents/connection-scope";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { mintLinkedinAccessToken } from "@/lib/serverless/linkedin-oauth";

/**
 * POST /api/runtime/linkedin/token
 *
 * Runtime-only: a per-tenant runtime exchanges its gateway secret for the
 * calling agent's LinkedIn access token, which the `linkedin_*` tools use for
 * one call and never store. The token stays encrypted on the control plane
 * (same split as the gbp/gws/freee mints). Agent-only: there is no member or
 * agent computer-wide fallback, because the token IS the person the agent
 * posts as.
 *
 * Body: { tenantId: string, agentSlug: string }
 * 200:  { accessToken, expiresAt, personUrn, name, email }
 * 404:  no connection (the agent shows the LinkedIn card: request_connection)
 * 409:  the connection expired or needs reconnecting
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
      { error: "this agent has no LinkedIn connection" },
      { status: 404, headers: NO_STORE },
    );
  }
  const minted = await mintLinkedinAccessToken(tenantId, agent.id);
  if (!minted.ok) {
    return NextResponse.json({ error: minted.error }, { status: minted.status, headers: NO_STORE });
  }
  return NextResponse.json(
    {
      accessToken: minted.accessToken,
      expiresAt: minted.expiresAt,
      personUrn: minted.personUrn,
      name: minted.name,
      email: minted.email,
    },
    { headers: NO_STORE },
  );
}
