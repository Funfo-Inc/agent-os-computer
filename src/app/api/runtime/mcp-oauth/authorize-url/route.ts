import { NextResponse, type NextRequest } from "next/server";

import {
  canManageAgentConnection,
  resolveConnectionAgent,
} from "@/lib/agents/connection-scope";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { startAgentMcpConsent } from "@/lib/serverless/mcp-oauth";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * POST /api/runtime/mcp-oauth/authorize-url
 *
 * Runtime-only: the in-conversation MCP auth flow (`mcp_auth_setup`) asks the
 * control plane to make the agent's connection to an MCP server usable — the
 * SAME shared core as the Connections-tab Sign in / Reconnect button
 * (`startAgentMcpConsent`): the SDK first attempts a silent token refresh
 * (`status: "ready"`, nothing for the user to do); only when re-consent is
 * genuinely required does it return the consent URL, which the agent shares
 * in chat. The user completes it in the browser; the standard callback
 * (`/api/mcp/oauth/callback`) stores the tokens against the agent's own row.
 *
 * Body: { tenantId: string, clientId: string, serverKey?: string,
 *         agentSlug: string, userId: string }
 * 200:  { ref, status: "ready" } | { ref, status: "awaiting_authorization", url }
 * 403:  the requesting user may not connect this agent
 *
 * Per-agent (docs/plans/per-agent-auth.md): consent always runs against the
 * acting AGENT's own connection row. Connecting is an EDIT of the agent —
 * owners/admins may connect any agent, members only agents they own — so
 * `userId` (the person chatting) is authorized here exactly like the UI path.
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
    clientId?: unknown;
    serverKey?: unknown;
    agentSlug?: unknown;
    userId?: unknown;
  } | null;
  const tenantId = typeof body?.tenantId === "string" ? body.tenantId : "";
  const clientId =
    typeof body?.clientId === "string" ? body.clientId.trim().toLowerCase() : "";
  const serverKey =
    typeof body?.serverKey === "string" ? body.serverKey.trim().toLowerCase() : "";
  const agentSlug =
    typeof body?.agentSlug === "string" && SLUG_RE.test(body.agentSlug) ? body.agentSlug : "";
  const userId = typeof body?.userId === "string" && UUID_RE.test(body.userId) ? body.userId : "";
  if (!UUID_RE.test(tenantId) || !clientId || !agentSlug || !userId) {
    return NextResponse.json(
      { error: "tenantId, clientId, agentSlug and userId required" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const agent = await resolveConnectionAgent(tenantId, agentSlug).catch(() => null);
  if (!agent) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }
  const { data: memberRow } = await supabaseAdmin()
    .from("tenant_members")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .maybeSingle<{ role: string }>();
  if (!canManageAgentConnection(memberRow?.role ?? null, agent, userId)) {
    return NextResponse.json(
      {
        error:
          "This user may not connect this agent — the agent's owner or an agent computer owner/admin must authorize it.",
      },
      { status: 403, headers: NO_STORE },
    );
  }

  const started = await startAgentMcpConsent({
    tenantId,
    clientId,
    serverKey: serverKey || clientId,
    agentId: agent.id,
    connectedByUserId: userId,
    origin: new URL(request.url).origin,
  });
  if (!started.ok) {
    return NextResponse.json(
      { error: started.error },
      { status: started.stage === "ensure" ? 404 : 502, headers: NO_STORE },
    );
  }
  return NextResponse.json(
    started.status === "redirect"
      ? { ref: started.ref, status: "awaiting_authorization", url: started.authorizationUrl }
      : { ref: started.ref, status: "ready" },
    { headers: NO_STORE },
  );
}
