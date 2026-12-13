import { MCPClient, type MCPClientProtocolVersion } from "@mastra/mcp";
import type { MastraEditor } from "@mastra/editor";
import type { StorageMCPServerConfig } from "@mastra/core/storage";

import type { RuntimeEnv } from "./config.js";
import { stdioServerLaunch } from "./mcp-stdio-launch.js";
import { commandMode } from "./command-sandbox.js";

/**
 * Serve-time MCP tools for workspace agents.
 *
 * Stored MCP clients (editor store, `mcp_client_versions`) are resolved into
 * live tools here — NOT via `applyStoredOverrides`, whose resolution the
 * runtime discards when it re-binds first-party tools on the editor fork (see
 * buildAgents). Agents with `mcp_client_ids` get a tools *function* that calls
 * `resolveMcpToolsForAgents` per turn and merges the result over the
 * first-party tools.
 *
 * Auth for HTTP servers:
 *  - `headers` — static headers stored in the server config (runtime volume;
 *    same exposure class as other runtime-held credentials).
 *  - `auth: { kind: "oauth", ref }` — the control plane owns the OAuth
 *    connection (consent, refresh tokens). The runtime pulls a short-lived
 *    access token from `POST {agentOsApiUrl}/api/runtime/mcp-oauth/token`
 *    (gateway-secret auth, `ref` = the control plane's connection row id) and
 *    injects it via a custom fetch. Tokens are cached in memory and re-pulled
 *    just before expiry or on a 401.
 *
 * MCPClient instances are cached per stored client and rebuilt when the
 * client's version changes or the tools listing goes stale, so a turn
 * normally costs zero extra round-trips after the first.
 */

/** Stored server config plus the runtime-lane fields the editor schema doesn't
 *  model: static auth headers, control-plane OAuth refs, and the subprocess
 *  working directory Agent-Plugins stdio servers pin to their plugin root. */
type StoredServer = StorageMCPServerConfig & {
  headers?: Record<string, string>;
  auth?: { kind?: string; ref?: string };
  cwd?: string;
  protocolVersion?: MCPClientProtocolVersion;
};

/**
 * `@mastra/mcp` 2.x opens every connection with a `server/discover` probe for
 * the 2026-07-28 revision and only then falls back to the old handshake. Every
 * server we connect to was set up against 1.x, which spoke the legacy handshake
 * only, so pin it: a legacy server that answers the probe with a 500 would
 * otherwise fail with no fallback, and stdio servers would be spawned twice
 * per client build (once for the probe). A stored `protocolVersion` opts a
 * server into the new revision.
 */
const DEFAULT_MCP_PROTOCOL: MCPClientProtocolVersion = "legacy";

type ResolvedStoredMcpClient = {
  id: string;
  servers?: Record<string, StorageMCPServerConfig>;
  activeVersionId?: string;
  resolvedVersionId?: string;
};

const TOOLS_TTL_MS = 5 * 60 * 1000;
/** Re-pull an access token this long before its reported expiry. */
const TOKEN_SKEW_MS = 60 * 1000;
/** Tokens without a reported expiry are re-pulled at this cadence. */
const TOKEN_DEFAULT_TTL_MS = 10 * 60 * 1000;

type ClientCacheEntry = {
  key: string;
  client: MCPClient;
  tools: Record<string, unknown>;
  fetchedAt: number;
  /**
   * The OAuth Authorization header the cached client's session was
   * established with (undefined for non-OAuth clients). Some MCP servers
   * (freee) bind their downstream API auth to the SESSION, not to each
   * request's header — so once the access token rotates, the old session
   * keeps failing with expired-token errors no matter what header we send.
   * A cache hit is only valid while the current token matches.
   */
  tokenHeader?: string;
};
const clientCache = new Map<string, ClientCacheEntry>();

type TokenCacheEntry = { header: string; expiresAt: number | null; fetchedAt: number };
const tokenCache = new Map<string, TokenCacheEntry>();

async function pullAccessToken(
  env: RuntimeEnv,
  ref: string,
  ownerUserId: string | null,
  agentSlug: string | null,
): Promise<TokenCacheEntry> {
  if (!env.agentOsApiUrl) {
    throw new Error(
      "OAuth MCP servers need APP_URL set on this runtime so it can reach the control plane.",
    );
  }
  const res = await fetch(`${env.agentOsApiUrl}/api/runtime/mcp-oauth/token`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-mastra-auth": env.gatewaySecret,
    },
    // agentSlug scopes the connection per-agent (the acting agent's own row
    // wins; clones get no fallback); ownerUserId keys the person's own older
    // connection. With neither, the control plane answers with nothing
    // (docs/security/connection-fallback.md).
    body: JSON.stringify({
      tenantId: env.tenantId,
      ref,
      ...(agentSlug ? { agentSlug } : {}),
      ...(ownerUserId ? { ownerUserId } : {}),
    }),
  });
  const body = (await res.json().catch(() => null)) as {
    accessToken?: string;
    tokenType?: string;
    expiresAt?: number | null;
    error?: string;
  } | null;
  if (!res.ok || !body?.accessToken) {
    throw new Error(body?.error ?? `MCP token request failed (${res.status})`);
  }
  return {
    header: `${body.tokenType ?? "Bearer"} ${body.accessToken}`,
    expiresAt: typeof body.expiresAt === "number" ? body.expiresAt : null,
    fetchedAt: Date.now(),
  };
}

async function tokenHeader(
  env: RuntimeEnv,
  ref: string,
  ownerUserId: string | null,
  agentSlug: string | null,
  force = false,
): Promise<string> {
  // Per-(agent, member) cache key: agent A's access token must never be served
  // to a request acting as agent B (or member B), even though they share the
  // stored ref.
  const cacheKey = `${ref}:${ownerUserId ?? ""}:${agentSlug ?? ""}`;
  const cached = tokenCache.get(cacheKey);
  if (!force && cached) {
    const fresh =
      cached.expiresAt === null
        ? Date.now() - cached.fetchedAt < TOKEN_DEFAULT_TTL_MS
        : cached.expiresAt - Date.now() > TOKEN_SKEW_MS;
    if (fresh) return cached.header;
  }
  const entry = await pullAccessToken(env, ref, ownerUserId, agentSlug);
  tokenCache.set(cacheKey, entry);
  return entry.header;
}

/**
 * Fetch wrapper injecting static headers and/or the OAuth Authorization
 * header into every MCP request (Streamable HTTP — `@mastra/mcp` 2.x has no
 * SSE transport). One 401 retry with a force-refreshed token covers tokens
 * revoked out-of-band.
 */
function authedFetch(
  env: RuntimeEnv,
  opts: {
    ref?: string;
    headers?: Record<string, string>;
    ownerUserId?: string | null;
    agentSlug?: string | null;
  },
): (url: string | URL | Request, init?: RequestInit) => Promise<Response> {
  const owner = opts.ownerUserId ?? null;
  const agentSlug = opts.agentSlug ?? null;
  return async (url, init) => {
    const headers = new Headers(init?.headers);
    for (const [k, v] of Object.entries(opts.headers ?? {})) headers.set(k, v);
    if (opts.ref) headers.set("authorization", await tokenHeader(env, opts.ref, owner, agentSlug));
    let res = await fetch(url, { ...init, headers });
    if (res.status === 401 && opts.ref) {
      headers.set("authorization", await tokenHeader(env, opts.ref, owner, agentSlug, true));
      res = await fetch(url, { ...init, headers });
    }
    return res;
  };
}

/**
 * Drop every cached access token pulled for one connection ref — used by the
 * in-chat auth tools after a (re)authorization so the next request mints
 * against the fresh grant instead of serving a cached dying token.
 */
export function evictLiveMcpTokens(ref: string): void {
  const prefix = `${ref}:`;
  for (const key of tokenCache.keys()) {
    if (key.startsWith(prefix)) tokenCache.delete(key);
  }
}

/**
 * Drop a deleted client's cached MCPClient (and close its connections) so a
 * later re-create with the same id starts clean.
 */
export function evictLiveMcpClient(clientId: string): void {
  // Cache keys are `${clientId}:${ownerUserId}` (per-member), so evict every
  // member's cached client for this id.
  const prefix = `${clientId}:`;
  for (const [key, cached] of clientCache) {
    if (key !== clientId && !key.startsWith(prefix)) continue;
    void cached.client.disconnect().catch(() => {});
    clientCache.delete(key);
  }
}

/**
 * Resolve the given stored MCP clients into a merged tools map
 * (`<server>_<tool>` keys, Mastra's MCP namespacing). A client that can't be
 * reached logs and contributes nothing — one broken MCP server must not take
 * down the agent's whole turn.
 */
export async function resolveMcpToolsForAgents(
  env: RuntimeEnv,
  editor: MastraEditor,
  clientIds: string[],
  ownerUserId: string | null = null,
  agentSlug: string | null = null,
): Promise<Record<string, unknown>> {
  const all: Record<string, unknown> = {};
  for (const clientId of clientIds) {
    try {
      const stored = (await editor.mcp.getById(clientId)) as ResolvedStoredMcpClient | null;
      if (!stored?.servers || Object.keys(stored.servers).length === 0) continue;

      // Cache the live MCPClient per (client, version, MEMBER, AGENT): the
      // client bakes in a fetch closure carrying this agent's/member's OAuth
      // token, so two agents (or members) sharing a clientId must not share
      // the cached client.
      const cacheKey = `${clientId}:${ownerUserId ?? ""}:${agentSlug ?? ""}`;
      const versionKey = `${clientId}:${stored.resolvedVersionId ?? stored.activeVersionId ?? ""}:${ownerUserId ?? ""}:${agentSlug ?? ""}`;
      const cached = clientCache.get(cacheKey);

      const servers: Record<string, Record<string, unknown>> = {};
      let firstOauthRef: string | undefined;
      for (const [serverName, raw] of Object.entries(stored.servers)) {
        const cfg = raw as StoredServer;
        if (cfg.type === "stdio") {
          if (!cfg.command) continue;
          // A stdio server is a command from a form or a plugin. It runs in
          // the agent's command sandbox, not as the server (mcp-stdio-launch.ts).
          const launch = stdioServerLaunch(
            {
              root: env.root,
              agentSlug,
              clientId,
              serverName,
              server: { command: cfg.command, args: cfg.args ?? [], env: cfg.env, cwd: cfg.cwd },
            },
            { commandsOff: commandMode(env) === "closed" },
          );
          if (!launch.ok) {
            console.warn(`[mcp-live] not starting stdio MCP server "${serverName}" (client "${clientId}"): ${launch.reason}`);
            continue;
          }
          servers[serverName] = {
            command: launch.command,
            args: launch.args,
            env: launch.env,
            cwd: launch.cwd,
            timeout: cfg.timeout,
            protocolVersion: cfg.protocolVersion ?? DEFAULT_MCP_PROTOCOL,
          };
          continue;
        }
        if (!cfg.url) continue;
        const def: Record<string, unknown> = {
          url: new URL(cfg.url),
          timeout: cfg.timeout,
          protocolVersion: cfg.protocolVersion ?? DEFAULT_MCP_PROTOCOL,
        };
        const hasStaticHeaders = cfg.headers && Object.keys(cfg.headers).length > 0;
        const oauthRef = cfg.auth?.kind === "oauth" ? cfg.auth.ref : undefined;
        if (oauthRef) firstOauthRef ??= oauthRef;
        if (hasStaticHeaders || oauthRef) {
          def.fetch = authedFetch(env, { ref: oauthRef, headers: cfg.headers, ownerUserId, agentSlug });
        }
        servers[serverName] = def;
      }
      if (Object.keys(servers).length === 0) continue;

      // For OAuth clients the cached session is only reusable while the
      // access token it was established with is still the current one — some
      // servers (freee) bind downstream API auth per SESSION, so after a
      // token refresh the old session keeps failing with expired-token
      // errors even though every request carries the fresh header.
      const currentTokenHeader = firstOauthRef
        ? await tokenHeader(env, firstOauthRef, ownerUserId, agentSlug).catch(() => undefined)
        : undefined;
      if (
        cached &&
        cached.key === versionKey &&
        Date.now() - cached.fetchedAt < TOOLS_TTL_MS &&
        cached.tokenHeader === currentTokenHeader
      ) {
        Object.assign(all, cached.tools);
        continue;
      }

      // Fresh id per build: MCPClient keeps a global instance cache by id, and
      // we must not be handed back the instance we're about to disconnect.
      const client = new MCPClient({
        id: `live:${versionKey}:${Date.now()}`,
        servers: servers as ConstructorParameters<typeof MCPClient>[0]["servers"],
      });
      const listed = await client.listToolsWithErrors();
      const tools = listed.tools as Record<string, unknown>;
      // Per-server failures don't throw — they come back in `errors` beside
      // whatever listed successfully. Name them: an SSE-only server, which 2.x
      // can no longer reach, otherwise looks exactly like "no tools".
      for (const [serverName, error] of Object.entries(listed.errors)) {
        console.warn(`[mcp-live] MCP server "${serverName}" (client "${clientId}") failed to list tools: ${error}`);
      }
      // Never cache an empty result: a turn racing OAuth completion would
      // otherwise pin "no tools" for TOOLS_TTL_MS even after the connection
      // turns active.
      if (Object.keys(tools).length === 0) {
        void client.disconnect().catch(() => {});
        console.warn(
          `[mcp-live] MCP client "${clientId}" listed no tools; not caching (retries next turn)`,
        );
        continue;
      }
      if (cached) void cached.client.disconnect().catch(() => {});
      clientCache.set(cacheKey, {
        key: versionKey,
        client,
        tools,
        fetchedAt: Date.now(),
        tokenHeader: currentTokenHeader,
      });
      Object.assign(all, tools);
    } catch (err) {
      console.warn(
        `[mcp-live] could not resolve tools for MCP client "${clientId}": ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
  return all;
}
