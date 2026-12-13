import { NextResponse, type NextRequest } from "next/server";

import { resolveConnectionAgent, type ConnectionAgent } from "@/lib/agents/connection-scope";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { gwsApisForScopeSet, gwsGoogleAppHint } from "@/lib/connections/gws-own-app-hint";
import { resolveTemplateLaneScope } from "@/lib/connections/lanes";
import { ownGoogleAppHint, ownGoogleAppIsOptional } from "@/lib/serverless/google-own-app";
import { mintGwsAccessToken } from "@/lib/serverless/gws-oauth";

/**
 * POST /api/runtime/gws/token
 *
 * Runtime-only: a per-tenant runtime exchanges its gateway secret for a
 * short-lived Google Workspace access token, which the `gws_pull_token` tool
 * writes to the agent's on-volume token file for the `gws` CLI. The refresh
 * token stays in the control plane (same split as the codex/freee/gbp/MCP
 * token mints).
 *
 * Body: { tenantId: string, agentSlug?: string, ownerUserId?: string }
 * 200:  { accessToken, expiresAt: number | null }
 * 404:  no connection at all (the agent shows the connect card)
 * 409:  the Google Workspace connection needs to be reconnected
 *
 * Both carry `googleApp`, what the agent computer has for a Google Cloud
 * project of its own (`gws-own-app-hint.ts`; since 2026-12-06), so the agent
 * knows whether there is a setup to walk the person through with the
 * runtime's `google-app-setup` skill:
 *   "missing"   the Mac app with none saved: the sign-in needs one first
 *   "optional"  the cloud with none saved: one click through our own apps,
 *               and a project of the agent computer's own is a choice
 *   "saved"     one saved: a single sign-in; `enableApisUrl` opens the page
 *               that turns this agent's Google APIs on in that project
 *   "multiple"  several saved: the person picks one on the card
 * Left out when the lookup fails, and the plain message stands.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

async function refusal(
  tenantId: string,
  agent: ConnectionAgent | null,
  error: string,
  status: number,
): Promise<Response> {
  const hint =
    status === 404 || status === 409
      ? await ownGoogleAppHint(
          tenantId,
          gwsApisForScopeSet(agent ? resolveTemplateLaneScope(agent.slug, agent.template_id, "gws") : null),
        )
          .then((saved) => gwsGoogleAppHint(saved, ownGoogleAppIsOptional()))
          .catch(() => undefined)
      : undefined;
  return NextResponse.json({ error, ...hint }, { status, headers: NO_STORE });
}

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
  const agent = agentSlug ? await resolveConnectionAgent(tenantId, agentSlug).catch(() => null) : null;
  const minted = await mintGwsAccessToken(tenantId, { agentId: agent?.id ?? null, ownerUserId });
  if (!minted.ok) return refusal(tenantId, agent, minted.error, minted.status);
  return NextResponse.json(
    { accessToken: minted.accessToken, expiresAt: minted.expiresAt },
    { headers: NO_STORE },
  );
}
