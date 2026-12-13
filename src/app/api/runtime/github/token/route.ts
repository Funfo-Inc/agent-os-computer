import { NextResponse, type NextRequest } from "next/server";

import { resolveConnectionAgent } from "@/lib/agents/connection-scope";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { mintGithubAccessToken } from "@/lib/serverless/github-oauth";

/**
 * POST /api/runtime/github/token
 *
 * Runtime-only: a per-tenant runtime exchanges its gateway secret for the
 * agent's GitHub access token, which the `github_pull_token` tool writes into
 * the agent's own `gh` config home (`hosts.yml`) so `gh` and `git` are
 * authenticated. Any refresh token stays in the control plane (same split as
 * the codex/gws/freee/gbp/MCP token mints).
 *
 * `expiresAt` is null for a classic OAuth-App token (GitHub never expires
 * those); a GitHub-App user token carries its ~8h expiry. `login`/`userId`
 * identify the connected account so the runtime can stamp commit identity.
 *
 * `access` is the consent preset the connection was made with: `repo` (full
 * access as the account), `read` (read-only, on the repositories the
 * read-only app is installed on) or `write` (read & write, on the
 * repositories the read & write app is installed on).
 *
 * Body: { tenantId: string, agentSlug?: string, ownerUserId?: string }
 * 200:  { accessToken, expiresAt: number | null, login, userId, access }
 * 404:  no connection at all (the agent should point the user at the
 *       "Connect GitHub" card)
 * 409:  the GitHub connection needs to be reconnected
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
  const minted = await mintGithubAccessToken(tenantId, { agentId, ownerUserId });
  if (!minted.ok) {
    return NextResponse.json({ error: minted.error }, { status: minted.status, headers: NO_STORE });
  }
  return NextResponse.json(
    {
      accessToken: minted.accessToken,
      expiresAt: minted.expiresAt,
      login: minted.login,
      userId: minted.userId,
      access: minted.preset,
    },
    { headers: NO_STORE },
  );
}
