import { NextResponse, type NextRequest } from "next/server";

import {
  canManageAgentConnection,
  resolveConnectionAgent,
} from "@/lib/agents/connection-scope";
import { currentTenant } from "@/lib/api/current-tenant";
import { getMcpCatalogEntry } from "@/lib/mcp/catalog";
import {
  disconnectAgentMcpConnection,
  startAgentMcpConsent,
  startMcpOAuth,
} from "@/lib/serverless/mcp-oauth";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * (Re)start the OAuth consent flow for a runtime MCP client's server —
 * the "Sign in" / "Reconnect" action on the agent Connections tab.
 *
 * Body:    { clientId: string, serverKey?: string, agentSlug?: string }
 * 200:     { ref, authorizationUrl }  — open in a popup/tab
 *          { ref, status: "active" }  — stored credentials still work
 *
 * With `agentSlug` (per-agent auth — the only path the UI uses now) the
 * consent runs against THE AGENT'S OWN connection row, created on first use:
 * connecting a clone therefore authorizes the clone, never touching the
 * source agent's credentials. Managing an agent's connection is an EDIT of
 * that agent (owners/admins any agent; members only their own). Without
 * `agentSlug` the legacy behavior remains: the CALLER's per-member row.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function POST(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    clientId?: unknown;
    serverKey?: unknown;
    agentSlug?: unknown;
  } | null;
  const clientId = typeof body?.clientId === "string" ? body.clientId.trim().toLowerCase() : "";
  const serverKey = typeof body?.serverKey === "string" ? body.serverKey.trim().toLowerCase() : "";
  const agentSlug = typeof body?.agentSlug === "string" ? body.agentSlug.trim() : "";
  if (!clientId) {
    return NextResponse.json({ error: "clientId required" }, { status: 400, headers: NO_STORE });
  }

  if (agentSlug) {
    // --- Per-agent path: consent against the agent's own row ----------------
    const agent = await resolveConnectionAgent(tenant.tenantId, agentSlug).catch(() => null);
    if (!agent) {
      return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
    }
    if (!canManageAgentConnection(tenant.role, agent, tenant.userId)) {
      return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
    }
    // Shared core with the in-chat mcp_auth_setup tool: ensure the agent's
    // own row (catalog seeds for a fresh one) and run the SDK auth flow.
    const started = await startAgentMcpConsent({
      tenantId: tenant.tenantId,
      clientId,
      serverKey: serverKey || clientId,
      agentId: agent.id,
      connectedByUserId: tenant.userId,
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
        ? { ref: started.ref, authorizationUrl: started.authorizationUrl }
        : { ref: started.ref, status: "active" },
      { headers: NO_STORE },
    );
  }

  let row: { id: string; url: string | null } | undefined;
  {
    // --- Legacy path: the caller's own per-member connection ----------------
    let query = supabaseAdmin()
      .from("agent_mcp_servers")
      .select("id, url, auth_type")
      .eq("tenant_id", tenant.tenantId)
      .eq("lane", "runtime")
      .eq("runtime_mcp_client_id", clientId)
      .eq("owner_user_id", tenant.userId)
      .is("agent_id", null);
    if (serverKey) query = query.eq("runtime_server_key", serverKey);
    const { data: rows } = await query.limit(1);
    const legacy = rows?.[0] as { id: string; url: string | null; auth_type: string } | undefined;
    if (!legacy?.url || legacy.auth_type !== "oauth") {
      return NextResponse.json(
        { error: "no OAuth connection for this MCP client" },
        { status: 404, headers: NO_STORE },
      );
    }
    row = legacy;
  }
  if (!row?.url) {
    return NextResponse.json(
      { error: "no OAuth connection for this MCP client" },
      { status: 404, headers: NO_STORE },
    );
  }

  try {
    const started = await startMcpOAuth({
      serverId: row.id,
      tenantId: tenant.tenantId,
      serverUrl: row.url,
      origin: new URL(request.url).origin,
      clientAuthMethod: getMcpCatalogEntry(clientId)?.dcrClientAuthMethod,
    });
    return NextResponse.json(
      started.status === "redirect"
        ? { ref: row.id, authorizationUrl: started.authorizationUrl }
        : { ref: row.id, status: "active" },
      { headers: NO_STORE },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await supabaseAdmin()
      .from("agent_mcp_servers")
      .update({ oauth_status: "error", oauth_error: message.slice(0, 500), oauth_state: null })
      .eq("id", row.id);
    return NextResponse.json({ error: message }, { status: 502, headers: NO_STORE });
  }
}

/**
 * Disconnect the agent's OAuth grant for one runtime MCP client — the 切断
 * action on the connections checklist row (parity with the GBP/freee/gws and
 * Lark lanes). Per-agent only (`agentSlug` required); same permission rule as
 * connecting. Tokens are stripped, the client registration is kept so a later
 * sign-in re-consents without re-registering, and the row returns to
 * `pending` ("Sign in").
 *
 * Body: { clientId: string, serverKey?: string, agentSlug: string }
 */
export async function DELETE(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    clientId?: unknown;
    serverKey?: unknown;
    agentSlug?: unknown;
  } | null;
  const clientId = typeof body?.clientId === "string" ? body.clientId.trim().toLowerCase() : "";
  const serverKey = typeof body?.serverKey === "string" ? body.serverKey.trim().toLowerCase() : "";
  const agentSlug = typeof body?.agentSlug === "string" ? body.agentSlug.trim() : "";
  if (!clientId) {
    return NextResponse.json({ error: "clientId required" }, { status: 400, headers: NO_STORE });
  }
  if (!agentSlug) {
    return NextResponse.json({ error: "agentSlug required" }, { status: 400, headers: NO_STORE });
  }

  const agent = await resolveConnectionAgent(tenant.tenantId, agentSlug).catch(() => null);
  if (!agent) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }
  if (!canManageAgentConnection(tenant.role, agent, tenant.userId)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  }

  try {
    const result = await disconnectAgentMcpConnection({
      tenantId: tenant.tenantId,
      clientId,
      serverKey: serverKey || undefined,
      agentId: agent.id,
    });
    return NextResponse.json({ ok: true, cleared: result.cleared }, { headers: NO_STORE });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 502, headers: NO_STORE });
  }
}
