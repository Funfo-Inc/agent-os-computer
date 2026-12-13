import { NextResponse, type NextRequest } from "next/server";

import {
  callerCanViewAgentConnections,
  canManageAgentConnection,
  resolveConnectionAgent,
} from "@/lib/agents/connection-scope";
import { currentTenant } from "@/lib/api/current-tenant";
import { hasEmbedMapping } from "@/lib/embed/visitor-server";
import { getMcpCatalogEntry } from "@/lib/mcp/catalog";
import { connectedAccountLabel } from "@/lib/mcp/connection-account";
import { pickMcpConnectionRow } from "@/lib/mcp/connection-pick";
import type { EncryptedEnvelope } from "@/lib/serverless/crypto";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type ConnectionRow = {
  id: string;
  runtime_mcp_client_id: string | null;
  runtime_server_key: string | null;
  name: string | null;
  oauth_status: string | null;
  oauth_error: string | null;
  tools_cache: { tools?: unknown[] } | null;
  agent_id: string | null;
  owner_user_id: string | null;
  connected_by_user_id: string | null;
  updated_at: string | null;
  oauth_data_enc: EncryptedEnvelope | null;
};

/**
 * GET /api/agents/mcp-connections?agent=<slug>
 *
 * Runtime-lane MCP connections, read straight from the control plane
 * (`agent_mcp_servers`) — NO runtime call. This is what the agent-detail
 * Connections tab uses to list + authorize MCP connections, so it works even
 * when the tenant runtime is asleep (OAuth is owned by the control plane; the
 * runtime is only needed to actually call the tools).
 *
 * With `agent` (per-agent auth — what the UI always sends now) the status is
 * resolved per (client, server) through the SAME chain the token mint uses
 * (`pickMcpConnectionRow`): the agent's own row first; a clone stops there —
 * so a cloned agent reads as unconnected until it is authorized itself, even
 * while its source's connection is active — then the viewer's own legacy
 * row. Without `agent`, the caller's own and shared connection rows are returned.
 */
export async function GET(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }

  const url = new URL(request.url);
  const agentSlug = url.searchParams.get("agent")?.trim() ?? "";
  const view = url.searchParams.get("view")?.trim() ?? "";
  const agent = agentSlug
    ? await resolveConnectionAgent(tenant.tenantId, agentSlug).catch(() => null)
    : null;
  if (agentSlug && !agent) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }

  // An embed visitor is an outside person holding a member account. They see
  // the connections of their own copy of an agent and nothing else: not the
  // list of who holds which connection, not the tenant-wide view, and not a
  // shared agent's connections, which would name the accounts the team signed
  // in with. The same rule as the lane routes (src/lib/connections/handlers.ts).
  let embedVisitor: boolean;
  try {
    embedVisitor = await hasEmbedMapping(tenant.tenantId, tenant.userId);
  } catch (error) {
    console.error("[mcp-connections] embed visitor lookup failed", error);
    return NextResponse.json({ error: "could not verify access" }, { status: 500, headers: NO_STORE });
  }
  if (embedVisitor) {
    if (!agent || view === "holders") {
      return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
    }
    if (agent.owner_user_id !== tenant.userId) {
      return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
    }
  }

  // A private agent's connections reach its owner and the people it is shared
  // with (canViewAgentConnections); to anyone else it does not exist.
  if (agent && !(await callerCanViewAgentConnections(tenant.tenantId, agent, tenant.userId))) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }

  const { data, error } = await supabaseAdmin()
    .from("agent_mcp_servers")
    .select(
      "id, runtime_mcp_client_id, runtime_server_key, name, oauth_status, oauth_error, tools_cache, agent_id, owner_user_id, connected_by_user_id, updated_at, oauth_data_enc",
    )
    .eq("tenant_id", tenant.tenantId)
    .eq("lane", "runtime");
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  let rows = ((data ?? []) as ConnectionRow[]).filter(
    (row) => typeof row.runtime_mcp_client_id === "string",
  );

  // The inventory and legacy unscoped view must not enumerate personal accounts.
  const { data: connectionAgents, error: agentsError } = await supabaseAdmin()
    .from("agents")
    .select("id, owner_user_id, run_visibility")
    .eq("tenant_id", tenant.tenantId);
  if (agentsError) return NextResponse.json({ error: agentsError.message }, { status: 500, headers: NO_STORE });
  const visibleAgentIds = new Set((connectionAgents ?? [])
    .filter((a) => a.owner_user_id === tenant.userId || a.run_visibility === "public" ||
      (a.run_visibility === "admins" && (tenant.role === "owner" || tenant.role === "admin")))
    .map((a) => a.id));
  // The per-agent view (status only, no account identity) also needs THIS
  // agent's own rows — even when it is someone else's private agent shared with
  // the caller, who passed the gate above. Its owner's legacy rows are loaded
  // only to name the server; the status resolves for the viewer.
  const resolving = agent && view !== "holders" ? agent : null;
  rows = rows.filter((row) => row.agent_id
    ? visibleAgentIds.has(row.agent_id) || row.agent_id === resolving?.id
    : !row.owner_user_id || row.owner_user_id === tenant.userId ||
      row.owner_user_id === resolving?.owner_user_id);

  /**
   * The catalog's one-time setup caveat for this server, when it has one
   * (`MCP_CATALOG[].note`). Some providers gate consent on account setup we
   * can't do for the tenant — Money Forward needs its 全権管理者 to enable the
   * App Portal and grant アプリ連携権限 first, or the sign-in dies on Money
   * Forward's own screens with nothing to show for it. The note existed in the
   * catalog but was returned only by /api/mcp/catalog, which no UI reads, so
   * the person clicking Sign in never saw the prerequisite.
   */
  const noteFor = (clientId: string) => getMcpCatalogEntry(clientId)?.note ?? null;

  const toConnection = (row: ConnectionRow) => {
    const cache = row.tools_cache;
    const tools = Array.isArray(cache?.tools)
      ? cache!.tools
          .map((tool) => {
            const t = tool as { name?: unknown; description?: unknown };
            return {
              name: typeof t.name === "string" ? t.name : "",
              description: typeof t.description === "string" ? t.description : undefined,
            };
          })
          .filter((t) => t.name)
      : [];
    return {
      clientId: row.runtime_mcp_client_id as string,
      serverKey: row.runtime_server_key ?? null,
      name: row.name ?? (row.runtime_mcp_client_id as string),
      status: row.oauth_status ?? null,
      error: row.oauth_error ?? null,
      note: noteFor(row.runtime_mcp_client_id as string),
      toolCount: tools.length,
      tools,
    };
  };
  /** The server exists but THIS agent has no usable connection to it yet. */
  const toUnconnected = (row: ConnectionRow) => ({
    clientId: row.runtime_mcp_client_id as string,
    serverKey: row.runtime_server_key ?? null,
    name: row.name ?? (row.runtime_mcp_client_id as string),
    status: null,
    error: null,
    note: noteFor(row.runtime_mcp_client_id as string),
    toolCount: null,
    tools: [],
  });

  if (view === "holders") {
    // Who holds a connection to each server — the workspace-level answer the
    // MCP audit page renders. Per-agent auth means one server can carry any
    // number of connections (one per agent, each potentially a different
    // provider account), plus legacy member-scoped rows. No secrets: status
    // and attribution only. The provider-side identity is NOT stored for MCP
    // OAuth (tokens are opaque), so attribution is the agent + who ran the
    // OAuth dance.
    const agentIds = [...new Set(rows.map((r) => r.agent_id).filter(Boolean))] as string[];
    const agentById = new Map<string, { slug: string; name: string }>();
    if (agentIds.length > 0) {
      const { data: agentRows } = await supabaseAdmin()
        .from("agents")
        .select("id, slug, name")
        .eq("tenant_id", tenant.tenantId)
        .in("id", agentIds);
      for (const a of agentRows ?? []) {
        agentById.set(a.id as string, { slug: a.slug as string, name: a.name as string });
      }
    }
    return NextResponse.json(
      {
        holders: rows.map((row) => ({
          clientId: row.runtime_mcp_client_id as string,
          serverKey: row.runtime_server_key ?? null,
          status: row.oauth_status ?? null,
          error: row.oauth_error ?? null,
          agent: row.agent_id ? (agentById.get(row.agent_id) ?? null) : null,
          account: connectedAccountLabel(row.oauth_data_enc),
          connectedByUserId: row.connected_by_user_id ?? null,
          ownerUserId: row.owner_user_id ?? null,
          updatedAt: row.updated_at ?? null,
        })),
      },
      { headers: NO_STORE },
    );
  }

  if (!agent) {
    // Legacy tenant-wide view (no agent scoping).
    return NextResponse.json(
      { connections: rows.map((row) => toConnection(row)) },
      { headers: NO_STORE },
    );
  }

  // Per-agent view: one entry per (client, server), resolved through the same
  // chain the runtime token mint uses, so "connected" here means the agent's
  // tools will actually authenticate.
  const groups = new Map<string, ConnectionRow[]>();
  for (const row of rows) {
    const key = `${row.runtime_mcp_client_id}\u0000${row.runtime_server_key ?? ""}`;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  // Stamped like every lane route: may the VIEWER sign this agent in or
  // out? The composer chip and the checklist row swap their action for a
  // who-to-ask note when not (owners/admins shared agents; private connections
  // owner-only — `ownerOnly` tells the note to name the owner).
  const canManage = canManageAgentConnection(tenant.role, agent, tenant.userId);
  const ownerOnly = agent.run_visibility === "private";
  const connections = Array.from(groups.values()).map((group) => {
    // The viewer, as the person their own turn would name: the status says
    // what THEIR run of this agent would sign in with.
    const picked = pickMcpConnectionRow(group, {
      agentId: agent.id,
      agentIsClone: Boolean(agent.cloned_from_agent_id),
      ownerUserId: tenant.userId,
    });
    // No usable row for THIS agent (e.g. an unconnected clone): surface the
    // server as present-but-unconnected so the checklist renders a Sign in.
    return { ...(picked ? toConnection(picked) : toUnconnected(group[0])), canManage, ownerOnly };
  });

  return NextResponse.json({ connections }, { headers: NO_STORE });
}
