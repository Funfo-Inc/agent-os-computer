import { timingSafeEqual } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import { introspectLlmProxyToken } from "@/lib/api/llm-proxy-tokens";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/internal/llm-proxy/introspect
 *
 * Token introspection for the LLM proxy. The proxy can verify per-tenant
 * tokens offline (HMAC over `${tenantId}:${generation}` keyed by the shared
 * `LLM_PROXY_TOKEN` — see `llm-proxy-token-codec.ts`), but offline
 * verification can't see per-tenant generation bumps (revocations); this
 * endpoint is the source of truth. Proxies should cache positive results
 * briefly (minutes) so a revocation propagates without a per-request call.
 *
 * Auth: `Authorization: Bearer <LLM_PROXY_TOKEN>` — the shared platform
 * secret only the proxy and the control plane hold.
 *
 * Body: { token: string }  →  { active: false } | { active: true, tenantId }
 */
export async function POST(request: NextRequest) {
  const platformToken = serverEnv().llmProxyToken;
  if (!platformToken) {
    return NextResponse.json({ error: "not configured" }, { status: 503, headers: NO_STORE });
  }
  const auth = request.headers.get("authorization");
  const presented = auth?.startsWith("Bearer ") ? auth.slice("Bearer ".length) : null;
  if (!presented || !constantTimeEquals(presented, platformToken)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
  const token = typeof body?.token === "string" ? body.token : null;
  if (!token) {
    return NextResponse.json({ error: "token is required" }, { status: 400, headers: NO_STORE });
  }

  const result = await introspectLlmProxyToken(token);
  return NextResponse.json(result, { headers: NO_STORE });
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}
