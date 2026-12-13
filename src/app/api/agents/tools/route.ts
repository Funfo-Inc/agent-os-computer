import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { loadRuntimeTools, type RuntimeMcpClient } from "@/lib/api/runtime-agents";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Overlay control-plane-owned OAuth connection state onto the runtime's MCP
 * client list. The runtime only stores an opaque `auth.ref`; status/error and
 * the cached tool count live on the control plane (`agent_mcp_servers`,
 * lane='runtime') so the UI can render badges without another runtime call.
 */
async function overlayMcpOAuth(
  tenantId: string,
  mcpClients: RuntimeMcpClient[],
): Promise<RuntimeMcpClient[]> {
  if (mcpClients.length === 0) return mcpClients;
  // Legacy/shared rows only: per-agent rows (agent_id set) are one agent's
  // private connection state and must not color the workspace-wide list.
  const { data } = await supabaseAdmin()
    .from("agent_mcp_servers")
    .select("id, runtime_mcp_client_id, runtime_server_key, oauth_status, oauth_error, tools_cache")
    .eq("tenant_id", tenantId)
    .eq("lane", "runtime")
    .is("agent_id", null);
  if (!data || data.length === 0) return mcpClients;
  const byClient = new Map(
    data
      .filter((r) => typeof r.runtime_mcp_client_id === "string")
      .map((r) => [r.runtime_mcp_client_id as string, r]),
  );
  return mcpClients.map((client) => {
    const row = byClient.get(client.id);
    if (!row) return client;
    const cache = row.tools_cache as
      | { tools?: { name?: unknown; description?: unknown }[] }
      | null;
    const tools = Array.isArray(cache?.tools)
      ? cache.tools
          .map((tool) => ({
            name: typeof tool?.name === "string" ? tool.name : "",
            description: typeof tool?.description === "string" ? tool.description : null,
          }))
          .filter((tool) => tool.name.length > 0)
      : null;
    return {
      ...client,
      oauth: {
        ref: row.id as string,
        serverKey: (row.runtime_server_key as string | null) ?? null,
        status: (row.oauth_status as string | null) ?? null,
        error: (row.oauth_error as string | null) ?? null,
        toolCount: tools?.length ?? null,
        tools,
      },
    };
  });
}

export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const tools = await loadRuntimeTools(tenant.tenantId);
  if (!tools.ok) {
    return NextResponse.json(
      { error: tools.error },
      { status: tools.status, headers: NO_STORE },
    );
  }

  return NextResponse.json(
    {
      firstPartyTools: tools.firstPartyTools,
      bundles: tools.bundles,
      builtinTools: tools.builtinTools,
      // A header or an environment value saved on a connection is usually a
      // key. Owners and admins manage connections and see them; everyone else
      // (embed visitors hold a member account too) gets the names only.
      mcpClients: await overlayMcpOAuth(
        tenant.tenantId,
        tenant.role === "owner" || tenant.role === "admin" ? tools.mcpClients : tools.mcpClients.map(withoutSecretValues),
      ),
      toolProviders: tools.toolProviders,
      capabilities: tools.capabilities,
      runtimeOutdated: tools.runtimeOutdated ?? false,
    },
    { headers: NO_STORE },
  );
}

const HIDDEN_VALUE = "••••••••";

function withoutSecretValues(client: RuntimeMcpClient): RuntimeMcpClient {
  const hide = (values: Record<string, string> | undefined) =>
    values ? Object.fromEntries(Object.keys(values).map((key) => [key, HIDDEN_VALUE])) : values;
  return {
    ...client,
    servers: Object.fromEntries(
      Object.entries(client.servers).map(([key, server]) => [
        key,
        { ...server, ...(server.headers ? { headers: hide(server.headers) } : {}), ...(server.env ? { env: hide(server.env) } : {}) },
      ]),
    ),
  };
}
