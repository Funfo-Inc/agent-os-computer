import { NextResponse, type NextRequest } from "next/server";

import { resolveConnectionAgent } from "@/lib/agents/connection-scope";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { mintFreeeAccessToken } from "@/lib/serverless/freee-oauth";

/**
 * POST /api/runtime/freee/token
 *
 * Runtime-only: a per-tenant runtime exchanges its gateway secret for a
 * short-lived freee REST access token (for `freee_receipt_upload`). The refresh
 * token stays in the control plane (same split as the codex/MCP token mints).
 *
 * Body: { tenantId: string, agentSlug?: string, ownerUserId?: string }
 * 200:  { accessToken, expiresAt: number | null }
 * 409:  the freee connection needs to be reconnected
 *
 * Credential resolution (docs/plans/per-agent-auth.md): `agentSlug` (the
 * EXECUTING agent) selects the agent's own connection first; when the agent
 * has none, `ownerUserId` (the session owner) keys that person's own legacy
 * per-member row. A request naming nobody gets no member row at all: it used
 * to get the agent computer owner's (docs/security/connection-fallback.md).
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
  // Optional scope hints; invalid values are ignored (treated as absent) so a
  // malformed field degrades to the legacy fallback instead of failing.
  const ownerUserId =
    typeof body?.ownerUserId === "string" && UUID_RE.test(body.ownerUserId) ? body.ownerUserId : null;
  const agentSlug =
    typeof body?.agentSlug === "string" && SLUG_RE.test(body.agentSlug) ? body.agentSlug : null;
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  // Unknown/deleted slug ⇒ no agent row ⇒ the mint's legacy fallback applies.
  const agentId = agentSlug
    ? await resolveConnectionAgent(tenantId, agentSlug)
        .then((agent) => agent?.id ?? null)
        .catch(() => null)
    : null;
  const minted = await mintFreeeAccessToken(tenantId, { agentId, ownerUserId });
  if (!minted.ok) {
    return NextResponse.json({ error: minted.error }, { status: minted.status, headers: NO_STORE });
  }
  return NextResponse.json({ accessToken: minted.accessToken, expiresAt: minted.expiresAt }, { headers: NO_STORE });
}
