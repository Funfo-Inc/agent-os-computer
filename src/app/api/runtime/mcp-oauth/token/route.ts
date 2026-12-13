import { NextResponse, type NextRequest } from "next/server";

import { resolveConnectionAgent } from "@/lib/agents/connection-scope";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { mintMcpAccessToken } from "@/lib/serverless/mcp-oauth";

/**
 * POST /api/runtime/mcp-oauth/token
 *
 * Runtime-only endpoint: a per-tenant runtime exchanges its gateway secret for
 * a short-lived access token of an OAuth-connected MCP server. The refresh
 * token (and the whole OAuth client state) stays in the control plane — the
 * runtime only ever holds access tokens, so a compromised runtime can mint
 * fresh ones only while its gateway secret remains valid (same blast radius
 * as the secret itself).
 *
 * Auth: bearer / X-Mastra-Auth = the runtime gateway secret, same shape as
 * /api/runtime/drive/* and /api/runtime/email/send.
 *
 * Body:    { tenantId: string, ref: string, agentSlug?: string, ownerUserId?: string }
 *            // ref = agent_mcp_servers.id, the `authRef` stored in the
 *            // runtime client config — identifies WHICH connection is meant.
 *            // agentSlug = the ACTING agent: its own per-agent row wins, and
 *            // for cloned agents it is the only acceptable row (per-agent
 *            // auth). ownerUserId = the person behind the request, whose
 *            // own legacy row is the only fallback. Neither ⇒ 404: the row
 *            // `ref` names is never handed out just because the config
 *            // points at it (docs/security/connection-fallback.md).
 * 200:     { accessToken, tokenType, expiresAt: number | null }
 * 404:     no connection for this agent/scope (UI shows "Sign in")
 * 409:     the connection needs a user re-consent (UI shows "Reconnect")
 * 503:     the server's sign-in service could not renew the token just now;
 *          the connection stays signed in. { error, retryAfterSeconds } and a
 *          `Retry-After` header say when to ask again.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

export async function POST(request: NextRequest): Promise<Response> {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    ref?: unknown;
    agentSlug?: unknown;
    ownerUserId?: unknown;
  } | null;
  const tenantId = typeof body?.tenantId === "string" ? body.tenantId : "";
  const ref = typeof body?.ref === "string" ? body.ref : "";
  if (!UUID_RE.test(tenantId) || !UUID_RE.test(ref)) {
    return NextResponse.json({ error: "tenantId and ref required" }, { status: 400, headers: NO_STORE });
  }
  // Optional scope hints; an invalid value is ignored (→ treated as not named).
  const ownerUserId =
    typeof body?.ownerUserId === "string" && UUID_RE.test(body.ownerUserId) ? body.ownerUserId : null;
  const agentSlug =
    typeof body?.agentSlug === "string" && SLUG_RE.test(body.agentSlug) ? body.agentSlug : null;
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  // Unknown/deleted slug ⇒ no agent row ⇒ only the named person's own legacy row.
  const agent = agentSlug
    ? await resolveConnectionAgent(tenantId, agentSlug).catch(() => null)
    : null;
  const minted = await mintMcpAccessToken({
    serverId: ref,
    tenantId,
    ownerUserId,
    agentId: agent?.id ?? null,
    agentIsClone: Boolean(agent?.cloned_from_agent_id),
  });
  if (!minted.ok) {
    const retry = minted.retryAfterSeconds;
    return NextResponse.json(
      { error: minted.error, ...(retry ? { retryAfterSeconds: retry } : {}) },
      { status: minted.status, headers: retry ? { ...NO_STORE, "Retry-After": String(retry) } : NO_STORE },
    );
  }
  return NextResponse.json(
    { accessToken: minted.accessToken, tokenType: minted.tokenType, expiresAt: minted.expiresAt },
    { headers: NO_STORE },
  );
}
