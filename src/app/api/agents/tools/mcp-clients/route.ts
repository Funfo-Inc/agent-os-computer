import { NextResponse, type NextRequest } from "next/server";

import {
  canManageAgentConnection,
  resolveConnectionAgent,
} from "@/lib/agents/connection-scope";
import { currentTenant } from "@/lib/api/current-tenant";
import { createRuntimeMcpClient, deleteRuntimeMcpClient, loadRuntimeTools } from "@/lib/api/runtime-agents";
import { getMcpCatalogEntry } from "@/lib/mcp/catalog";
import { resolvePlatformClient } from "@/lib/mcp/platform-clients";
import { encryptionConfigured } from "@/lib/serverless/crypto";
import { startMcpOAuth } from "@/lib/serverless/mcp-oauth";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Create (or update) a runtime MCP client.
 *
 * The plain path forwards the payload to the runtime's editor store. With
 * `authType: "oauth"` (HTTP transport only) the control plane additionally
 * owns an OAuth connection for the server: it creates/reuses an
 * `agent_mcp_servers` row (lane='runtime') holding the encrypted OAuth state,
 * passes the row id to the runtime as `authRef` (stored inside the server
 * config), and starts the consent flow — the response carries
 * `mcpOAuth.authorizationUrl` for the UI to open. The runtime never sees
 * refresh tokens; it pulls short-lived access tokens from
 * /api/runtime/mcp-oauth/token using that ref.
 *
 * With `agentSlug` the OAuth connection row is scoped to THAT AGENT
 * (per-agent auth: `agent_id` set, `owner_user_id` NULL, connector recorded
 * in `connected_by_user_id`); without it the legacy per-member row keyed by
 * the caller is used. The `authRef` stored in the shared client config only
 * identifies the connection family — the mint re-resolves whose row to use
 * from the acting agent at token time.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
// Mirrors the runtime's normalizeIdentifier so the row key matches the server
// key the runtime stores.
const IDENT_RE = /^[a-z0-9](?:[a-z0-9-]{0,63}[a-z0-9])?$/;

function ident(value: unknown): string {
  const trimmed = typeof value === "string" ? value.trim().toLowerCase() : "";
  return IDENT_RE.test(trimmed) ? trimmed : "";
}

export async function POST(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  // Any member may connect their OWN MCP credentials (Phase 4b: per-member
  // connections). The caller is the connection owner.

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return NextResponse.json({ error: "invalid body" }, { status: 400, headers: NO_STORE });
  }

  // One-click catalog add: resolve a curated entry server-side — fill
  // url/transport/auth/scope, and for platform-app servers (no DCR) inject the
  // Agent OS-registered OAuth client so the browser never handles the secret.
  let platformCreds: { clientId: string; clientSecret?: string } | null = null;
  let dcrClientAuthMethod: "none" | undefined;
  if (typeof body.catalogId === "string" && body.catalogId.trim()) {
    const entry = getMcpCatalogEntry(body.catalogId.trim());
    if (!entry) {
      return NextResponse.json({ error: "unknown MCP catalog id" }, { status: 400, headers: NO_STORE });
    }
    dcrClientAuthMethod = entry.dcrClientAuthMethod;
    body.url = entry.url;
    body.transport = entry.transport;
    if (!body.id) body.id = entry.id;
    if (!body.serverName) body.serverName = entry.id;
    if (!body.name) body.name = entry.name;
    if (entry.auth === "oauth") body.authType = "oauth";
    if (entry.defaultScopes && !body.oauthScope) body.oauthScope = entry.defaultScopes;
    if (entry.timeoutMs && body.timeout === undefined) body.timeout = entry.timeoutMs;
    if (entry.platformClient) {
      platformCreds = resolvePlatformClient(entry.platformClient);
      if (!platformCreds) {
        return NextResponse.json(
          {
            error: `${entry.name} isn't set up for one-click connect in this environment. Add it manually with your own client_id, or set the platform app credentials.`,
          },
          { status: 503, headers: NO_STORE },
        );
      }
    }
  }
  delete body.catalogId;

  const wantsOAuth = body.authType === "oauth";
  // Control-plane-only fields never reach the runtime.
  const { oauthScope, oauthClientId, oauthClientSecret, agentSlug, ...runtimePayload } = body;
  delete runtimePayload.authType;
  // Which saved sign-in a connection uses is decided here (the OAuth path
  // below), never by the caller: naming someone else's would attach their
  // token to a server address the caller chose.
  delete runtimePayload.authRef;

  // An MCP connection is shared by every agent that lists it, and saving one
  // under an existing id replaces its address and command. A member may add a
  // new connection, and may sign in to an existing one with their own account
  // (same address), but only an owner or admin may change what an existing
  // one points at. Before, any member could repoint a shared connection to
  // their own server and receive the tokens every agent sent it.
  if (tenant.role !== "owner" && tenant.role !== "admin") {
    const existingId = ident(body.id);
    const tools = await loadRuntimeTools(tenant.tenantId);
    if (!tools.ok) {
      return NextResponse.json({ error: tools.error }, { status: tools.status, headers: NO_STORE });
    }
    const existingClient = existingId ? tools.mcpClients.find((client) => client.id === existingId) : undefined;
    if (existingClient) {
      const sameAddress =
        wantsOAuth &&
        typeof body.url === "string" &&
        Object.values(existingClient.servers).some(
          (server) => server.type === "http" && sameUrl(server.url, body.url as string),
        );
      if (!sameAddress) {
        return NextResponse.json(
          { error: "This MCP connection already exists. Ask an owner or admin to change it." },
          { status: 403, headers: NO_STORE },
        );
      }
    }
  }

  // Per-agent scoping (optional): the OAuth connection row belongs to this
  // agent. Managing an agent's connection is an EDIT of that agent.
  let connectionAgent: { id: string } | null = null;
  if (typeof agentSlug === "string" && agentSlug.trim()) {
    const agent = await resolveConnectionAgent(tenant.tenantId, agentSlug.trim()).catch(() => null);
    if (!agent) {
      return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
    }
    if (!canManageAgentConnection(tenant.role, agent, tenant.userId)) {
      return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
    }
    connectionAgent = { id: agent.id };
  }

  if (!wantsOAuth) {
    const created = await createRuntimeMcpClient(tenant.tenantId, runtimePayload);
    if (!created.ok) {
      return NextResponse.json(
        { error: created.error },
        { status: created.status, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { mcpClient: created.mcpClient },
      { status: 201, headers: NO_STORE },
    );
  }

  // --- OAuth path -------------------------------------------------------------
  if (body.transport !== "http") {
    return NextResponse.json(
      { error: "OAuth is only supported for HTTP MCP servers" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!encryptionConfigured()) {
    return NextResponse.json(
      { error: "OAuth connections need secret encryption configured for this environment" },
      { status: 503, headers: NO_STORE },
    );
  }
  const clientId = ident(body.id);
  const serverKey = ident(body.serverName) || clientId;
  if (!clientId) {
    return NextResponse.json({ error: "invalid MCP client id" }, { status: 400, headers: NO_STORE });
  }
  let url: URL;
  try {
    url = new URL(typeof body.url === "string" ? body.url : "");
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("scheme");
  } catch {
    return NextResponse.json({ error: "a valid http(s) URL is required" }, { status: 400, headers: NO_STORE });
  }
  const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 80) : clientId;

  // One connection row per (tenant, client, server, AGENT) when agent-scoped,
  // else per (tenant, client, server, MEMBER) — re-creating the client reuses
  // the matching row (and restarts consent) instead of stranding old tokens.
  const admin = supabaseAdmin();
  let lookup = admin
    .from("agent_mcp_servers")
    .select("id")
    .eq("tenant_id", tenant.tenantId)
    .eq("lane", "runtime")
    .eq("runtime_mcp_client_id", clientId)
    .eq("runtime_server_key", serverKey);
  lookup = connectionAgent
    ? lookup.eq("agent_id", connectionAgent.id)
    : lookup.eq("owner_user_id", tenant.userId).is("agent_id", null);
  const { data: existing } = await lookup.maybeSingle<{ id: string }>();
  let rowId: string;
  if (existing) {
    rowId = existing.id;
    await admin
      .from("agent_mcp_servers")
      .update({ name, url: url.toString(), oauth_status: "pending", oauth_error: null })
      .eq("id", rowId);
  } else {
    const { data: row, error: insErr } = await admin
      .from("agent_mcp_servers")
      .insert({
        tenant_id: tenant.tenantId,
        // Per-agent rows keep owner_user_id NULL (legacy per-member key) and
        // record the connector as audit only.
        owner_user_id: connectionAgent ? null : tenant.userId,
        agent_id: connectionAgent?.id ?? null,
        connected_by_user_id: tenant.userId,
        lane: "runtime",
        name,
        transport: "http",
        url: url.toString(),
        auth_type: "oauth",
        oauth_status: "pending",
        runtime_mcp_client_id: clientId,
        runtime_server_key: serverKey,
      })
      .select("id")
      .single();
    if (insErr || !row) {
      return NextResponse.json(
        { error: insErr?.message ?? "could not create OAuth connection" },
        { status: 500, headers: NO_STORE },
      );
    }
    rowId = row.id;
  }

  const created = await createRuntimeMcpClient(tenant.tenantId, {
    ...runtimePayload,
    authRef: rowId,
  });
  if (!created.ok) {
    // Don't strand a connection row the runtime never learned about.
    if (!existing) await admin.from("agent_mcp_servers").delete().eq("id", rowId);
    return NextResponse.json(
      { error: created.error },
      { status: created.status, headers: NO_STORE },
    );
  }

  let mcpOAuth: { ref: string; authorizationUrl?: string; status?: string; error?: string };
  try {
    const started = await startMcpOAuth({
      serverId: rowId,
      tenantId: tenant.tenantId,
      serverUrl: url.toString(),
      origin: new URL(request.url).origin,
      scope: typeof oauthScope === "string" && oauthScope.trim() ? oauthScope.trim() : undefined,
      // Platform-app entries use the server-resolved client and ignore any
      // browser-supplied creds; otherwise fall back to a tenant's own client.
      clientId: platformCreds
        ? platformCreds.clientId
        : typeof oauthClientId === "string" && oauthClientId.trim()
          ? oauthClientId.trim()
          : undefined,
      clientSecret: platformCreds
        ? platformCreds.clientSecret
        : typeof oauthClientSecret === "string" && oauthClientSecret.trim()
          ? oauthClientSecret.trim()
          : undefined,
      clientAuthMethod: dcrClientAuthMethod,
    });
    mcpOAuth =
      started.status === "redirect"
        ? { ref: rowId, authorizationUrl: started.authorizationUrl }
        : { ref: rowId, status: "active" };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await admin
      .from("agent_mcp_servers")
      .update({ oauth_status: "error", oauth_error: message.slice(0, 500), oauth_state: null })
      .eq("id", rowId);
    mcpOAuth = { ref: rowId, error: message };
  }

  return NextResponse.json(
    { mcpClient: created.mcpClient, mcpOAuth },
    { status: 201, headers: NO_STORE },
  );
}

/**
 * DELETE /api/agents/tools/mcp-clients?id=<clientId>
 *
 * Removes a runtime MCP client: the runtime detaches it from agents and drops
 * the stored client; afterwards the control plane deletes the client's OAuth
 * connection rows (lane='runtime'), which destroys the stored tokens.
 */
export async function DELETE(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  if (!["owner", "admin"].includes(tenant.role)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  }

  const clientId = ident(new URL(request.url).searchParams.get("id"));
  if (!clientId) {
    return NextResponse.json({ error: "id required" }, { status: 400, headers: NO_STORE });
  }

  const deleted = await deleteRuntimeMcpClient(tenant.tenantId, clientId);
  if (!deleted.ok) {
    return NextResponse.json(
      { error: deleted.error },
      { status: deleted.status, headers: NO_STORE },
    );
  }

  await supabaseAdmin()
    .from("agent_mcp_servers")
    .delete()
    .eq("tenant_id", tenant.tenantId)
    .eq("lane", "runtime")
    .eq("runtime_mcp_client_id", clientId);

  return NextResponse.json({ ok: true, deleted: deleted.deleted }, { headers: NO_STORE });
}

/** The same server address, ignoring a trailing slash and letter case of the host. */
function sameUrl(a: string | undefined, b: string): boolean {
  try {
    const left = new URL(a ?? "");
    const right = new URL(b);
    const path = (url: URL) => url.pathname.replace(/\/+$/, "");
    return (
      left.protocol === right.protocol &&
      left.host === right.host &&
      path(left) === path(right) &&
      left.search === right.search
    );
  } catch {
    return false;
  }
}
