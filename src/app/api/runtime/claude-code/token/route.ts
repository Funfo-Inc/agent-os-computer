import { NextResponse, type NextRequest } from "next/server";

import { resolveConnectionAgent } from "@/lib/agents/connection-scope";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { mintClaudeCodeToken } from "@/lib/serverless/claude-code-connection";

/**
 * POST /api/runtime/claude-code/token
 *
 * Runtime-only: a per-tenant runtime exchanges its gateway secret for the
 * agent's Claude Code token, which the `claude_code_pull_token` tool writes
 * into the agent's own Claude config home so the `claude` CLI is
 * authenticated on the connected Claude subscription. The credential is the
 * long-lived output of the official `claude setup-token` flow — pasted on the
 * agent's "Connect Claude Code" card, stored encrypted, and only ever
 * consumed by the genuine Claude Code CLI (see
 * src/lib/serverless/claude-code-connection.ts for the policy rationale).
 *
 * Body: { tenantId: string, agentSlug: string }
 * 200:  { token, tokenHint }
 * 404:  no connection (the agent should point the user at the
 *       "Connect Claude Code" card)
 * 409:  the connection needs to be reconnected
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
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }
  const minted = await mintClaudeCodeToken(tenantId, agent.id);
  if (!minted.ok) {
    return NextResponse.json({ error: minted.error }, { status: minted.status, headers: NO_STORE });
  }
  return NextResponse.json(
    { token: minted.token, tokenHint: minted.tokenHint },
    { headers: NO_STORE },
  );
}
