import "server-only";

import { randomBytes } from "node:crypto";

import type { MCPOAuthClientProvider, OAuthStorage } from "@mastra/mcp";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";

import { serverEnv } from "@/env";
import { isCurrentMember } from "@/lib/agents/ownership";
import { authorizationScheme } from "@/lib/mcp/auth-scheme";
import { getMcpCatalogEntry } from "@/lib/mcp/catalog";
import { registrationTargetsOtherCallback } from "@/lib/mcp/client-registration";
import { pickMcpConnectionRow } from "@/lib/mcp/connection-pick";
import { buildMcpOAuthProvider } from "@/lib/mcp/oauth-provider";
import { resolvePlatformClient } from "@/lib/mcp/platform-clients";
import { authForSignIn, refreshMcpTokens } from "@/lib/mcp/token-refresh";
import { oauthCallbackUrl } from "@/lib/oauth/callback-url";
import { supabaseAdmin } from "@/lib/supabase/server";

import { decryptJson, encryptJson, type EncryptedEnvelope } from "./crypto";
import type { OAuthStart } from "@/lib/oauth/callback-rules";

/**
 * OAuth for remote MCP servers on the API (serverless) lane, per the MCP
 * authorization spec: OAuth 2.1 authorization-code + PKCE, with RFC 9728/8414
 * discovery and RFC 7591 dynamic client registration when the server supports
 * it. The MCP SDK's `auth()` orchestrates every leg; we supply the
 * `OAuthClientProvider` whose storage is the server row's `oauth_data_enc`
 * envelope (AES-256-GCM, same key as secret headers).
 *
 * Three legs, all control-plane:
 *  - start    — discovery (+ DCR) and the consent redirect URL; the row's
 *               `oauth_state` carries the single-use lookup key.
 *  - complete — the /api/mcp/oauth/callback exchange (code → tokens).
 *  - invoke   — `oauthProviderForInvoke` hands the MCPClient an authProvider
 *               that serves stored tokens and persists silent refreshes; if
 *               the SDK falls back to "redirect the user", the connection is
 *               beyond silent repair, so we flag the row for reconnect.
 */

const CALLBACK_PATH = "/api/mcp/oauth/callback";
/** An in-flight consent older than this is treated as expired. */
const PENDING_MAX_AGE_MS = 60 * 60 * 1000;

export function mcpOAuthCallbackUrl(origin: string): string {
  return oauthCallbackUrl(CALLBACK_PATH, origin);
}

type OAuthServerRow = {
  id: string;
  tenant_id: string;
  url: string | null;
  oauth_data_enc: EncryptedEnvelope | null;
  updated_at?: string;
};

/**
 * OAuthStorage over the row's `oauth_data_enc` envelope: one encrypted
 * string→string map holding the provider keys (`client_info`, `tokens`,
 * `code_verifier`) plus our own (`scope`, `preregistered_client`,
 * `redirect_url`). Reads are cached per instance (a provider lives for one
 * request); writes re-encrypt the whole map. Concurrent invoke-time refreshes
 * can race read-modify-write, but both writers store freshly minted tokens, so
 * last-write-wins is safe.
 */
class DbOAuthStorage implements OAuthStorage {
  private map: Record<string, string> | null = null;

  constructor(
    private readonly serverId: string,
    private readonly tenantId: string,
    initial?: EncryptedEnvelope | null,
  ) {
    if (initial !== undefined) this.map = decryptMap(initial);
  }

  private async load(): Promise<Record<string, string>> {
    if (this.map) return this.map;
    const { data, error } = await supabaseAdmin()
      .from("agent_mcp_servers")
      .select("oauth_data_enc")
      .eq("id", this.serverId)
      .eq("tenant_id", this.tenantId)
      .maybeSingle<{ oauth_data_enc: EncryptedEnvelope | null }>();
    if (error) throw new Error(`mcp oauth storage read failed: ${error.message}`);
    this.map = decryptMap(data?.oauth_data_enc ?? null);
    return this.map;
  }

  private async persist(): Promise<void> {
    const { error } = await supabaseAdmin()
      .from("agent_mcp_servers")
      .update({ oauth_data_enc: encryptJson(this.map ?? {}) })
      .eq("id", this.serverId)
      .eq("tenant_id", this.tenantId);
    if (error) throw new Error(`mcp oauth storage write failed: ${error.message}`);
  }

  async get(key: string): Promise<string | undefined> {
    return (await this.load())[key];
  }

  async set(key: string, value: string): Promise<void> {
    const map = await this.load();
    map[key] = value;
    // OAuthTokens carry a relative `expires_in`; stamp the issue time so
    // absolute expiry can be computed later (token minting for the runtime).
    if (key === "tokens") map.tokens_issued_at = String(Date.now());
    await this.persist();
  }

  async delete(key: string): Promise<void> {
    const map = await this.load();
    if (key in map) {
      delete map[key];
      await this.persist();
    }
  }
}

function decryptMap(envelope: EncryptedEnvelope | null): Record<string, string> {
  if (!envelope) return {};
  try {
    const value = decryptJson<Record<string, unknown>>(envelope);
    const map: Record<string, string> = {};
    for (const [k, v] of Object.entries(value)) {
      if (typeof v === "string") map[k] = v;
    }
    return map;
  } catch {
    // Wrong key / corrupted envelope: treat as empty so a reconnect can heal.
    return {};
  }
}

async function setOAuthFields(
  serverId: string,
  tenantId: string,
  fields: { oauth_status?: string | null; oauth_error?: string | null; oauth_state?: string | null },
): Promise<void> {
  const { error } = await supabaseAdmin()
    .from("agent_mcp_servers")
    .update(fields)
    .eq("id", serverId)
    .eq("tenant_id", tenantId);
  if (error) console.error("[mcp-oauth] status update failed", error.message);
}

export type McpOAuthStart =
  | { status: "redirect"; authorizationUrl: string }
  | { status: "active" };

/**
 * Begin (or restart) the consent flow for an `auth_type='oauth'` server row.
 * Performs discovery and client registration, persists the in-flight `state` +
 * PKCE verifier, and returns the consent URL to open in the browser. Returns
 * `active` without a redirect when stored credentials already work (e.g. a
 * reconnect where the refresh token is still valid).
 */
export async function startMcpOAuth(input: {
  serverId: string;
  tenantId: string;
  serverUrl: string;
  origin: string;
  /** Optional requested scope; persisted so reconnects reuse it. */
  scope?: string;
  /** Catalog scope for a pending specialist connection with no saved scope. */
  defaultScope?: string;
  /** Optional pre-registered client for servers without DCR. */
  clientId?: string;
  clientSecret?: string;
  /** DCR auth-method request (catalog `dcrClientAuthMethod`) — see ProviderInput. */
  clientAuthMethod?: "none";
}): Promise<McpOAuthStart> {
  const redirectUrl = mcpOAuthCallbackUrl(input.origin);
  const state = randomBytes(24).toString("base64url");
  const storage = new DbOAuthStorage(input.serverId, input.tenantId);

  if (input.scope) await storage.set("scope", input.scope);
  else if (input.defaultScope && !(await storage.get("scope"))) await storage.set("scope", input.defaultScope);
  if (input.clientId) {
    await storage.set(
      "preregistered_client",
      JSON.stringify({
        client_id: input.clientId,
        ...(input.clientSecret ? { client_secret: input.clientSecret } : {}),
      }),
    );
  }
  // The exchange leg must present the exact redirect_uri used here.
  await storage.set("redirect_url", redirectUrl);
  await setOAuthFields(input.serverId, input.tenantId, {
    oauth_status: "pending",
    oauth_error: null,
    oauth_state: state,
  });

  let consentUrl: URL | null = null;
  const provider = await buildMcpOAuthProvider({
    redirectUrl,
    storage,
    state,
    serverUrl: input.serverUrl,
    clientAuthMethod: input.clientAuthMethod,
    onRedirect: (url) => {
      consentUrl = url;
    },
  });

  const scope = await storage.get("scope");
  let result = await authForSignIn(provider, { serverUrl: input.serverUrl, scope });
  // The SDK reuses any stored dynamic registration, but a registration is
  // bound to the callback it was made for — and this row may have been
  // registered from another origin (local dev shares the database; the
  // in-chat sign-in always starts from the deployed app). Consent through it
  // is refused ("Invalid redirect URI"), so register again for this callback.
  // Only when a redirect is needed: a silent refresh never sends redirect_uri,
  // so a working registration is never thrown away.
  if (
    result === "REDIRECT" &&
    !(await storage.get("preregistered_client")) &&
    registrationTargetsOtherCallback(await storage.get("client_info"), redirectUrl)
  ) {
    await storage.delete("client_info");
    consentUrl = null;
    result = await auth(provider, { serverUrl: input.serverUrl, scope });
  }
  if (result === "AUTHORIZED") {
    await setOAuthFields(input.serverId, input.tenantId, {
      oauth_status: "active",
      oauth_error: null,
      oauth_state: null,
    });
    return { status: "active" };
  }
  if (!consentUrl) {
    throw new Error("The server's authorization flow did not produce a consent URL.");
  }
  return { status: "redirect", authorizationUrl: (consentUrl as URL).toString() };
}

export type McpOAuthCompletion =
  | { ok: true; serverId: string; tenantId: string; serverName: string }
  | { ok: false; error: string };

/**
 * Record a consent that the AUTHORIZATION SERVER refused — the callback came
 * back carrying `?error=` instead of a code, so there is nothing to exchange.
 *
 * Without this the row stays `pending` forever and the refusal exists only on
 * the popup page the user already closed: the Connections tab reads "not
 * signed in yet" with no reason, and nobody debugging later can tell a denied
 * consent from a user who wandered off mid-flow. Provider-side denials are
 * exactly the ones we can't reproduce (they depend on the tenant's own
 * account setup — Money Forward's App Portal prerequisite, a scope the admin
 * didn't grant), so the message is the whole diagnosis.
 *
 * The state is single-use either way: it's cleared here so a replayed
 * callback can't reopen a dead request. Best-effort — the caller still shows
 * the error page if the row can't be found.
 */
export async function failMcpOAuth(input: { state: string; error: string }): Promise<void> {
  const { data: row } = await supabaseAdmin()
    .from("agent_mcp_servers")
    .select("id, tenant_id")
    .eq("oauth_state", input.state)
    .maybeSingle<{ id: string; tenant_id: string }>();
  if (!row) return;
  await setOAuthFields(row.id, row.tenant_id, {
    oauth_status: "error",
    oauth_error: input.error.slice(0, 500),
    oauth_state: null,
  });
}

/**
 * What a callback's `state` says about its connection, for the checks every
 * callback makes before it saves a token (`oauth/callback-gate.ts`). Null when
 * no pending connection has this state.
 */
export async function peekMcpOAuthState(
  state: string,
): Promise<{ start: OAuthStart; serverName: string } | null> {
  const { data: row } = await supabaseAdmin()
    .from("agent_mcp_servers")
    .select("tenant_id, name, agent_id, owner_user_id, connected_by_user_id, updated_at")
    .eq("oauth_state", state)
    .maybeSingle<{
      tenant_id: string;
      name: string;
      agent_id: string | null;
      owner_user_id: string | null;
      connected_by_user_id: string | null;
      updated_at: string | null;
    }>();
  const starterUserId = row?.connected_by_user_id ?? row?.owner_user_id ?? null;
  if (!row || !starterUserId) return null;
  return {
    serverName: row.name,
    start: {
      provider: "mcp",
      tenantId: row.tenant_id,
      agentId: row.agent_id,
      starterUserId,
      startedAt: row.updated_at ? Date.parse(row.updated_at) : null,
    },
  };
}

/** Resolve `state` → row and exchange the authorization code for tokens. */
export async function completeMcpOAuth(input: {
  state: string;
  code: string;
  origin: string;
}): Promise<McpOAuthCompletion> {
  const { data: row } = await supabaseAdmin()
    .from("agent_mcp_servers")
    .select("id, tenant_id, name, url, oauth_data_enc, updated_at")
    .eq("oauth_state", input.state)
    .maybeSingle<OAuthServerRow & { name: string }>();
  if (!row || !row.url) {
    return { ok: false, error: "This authorization request is unknown or was already used." };
  }
  const startedAt = row.updated_at ? Date.parse(row.updated_at) : Number.NaN;
  if (Number.isFinite(startedAt) && Date.now() - startedAt > PENDING_MAX_AGE_MS) {
    await setOAuthFields(row.id, row.tenant_id, { oauth_state: null });
    return { ok: false, error: "This authorization request expired. Start the connection again." };
  }

  const storage = new DbOAuthStorage(row.id, row.tenant_id, row.oauth_data_enc);
  const redirectUrl = (await storage.get("redirect_url")) ?? mcpOAuthCallbackUrl(input.origin);
  const provider = await buildMcpOAuthProvider({ redirectUrl, storage, serverUrl: row.url });

  try {
    const result = await auth(provider, { serverUrl: row.url, authorizationCode: input.code });
    if (result !== "AUTHORIZED") {
      throw new Error("token exchange did not complete");
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await setOAuthFields(row.id, row.tenant_id, {
      oauth_status: "error",
      oauth_error: message.slice(0, 500),
      oauth_state: null,
    });
    return { ok: false, error: message };
  }

  await setOAuthFields(row.id, row.tenant_id, {
    oauth_status: "active",
    oauth_error: null,
    oauth_state: null,
  });
  // Exercise the fresh tokens once and cache the tool list for the UI
  // (toolCount badge). Best-effort: a failure here doesn't undo the connect.
  await cacheOAuthServerTools({ id: row.id, tenant_id: row.tenant_id, url: row.url }).catch((err) => {
    console.warn("[mcp-oauth] tools cache after connect failed", err instanceof Error ? err.message : err);
  });
  return { ok: true, serverId: row.id, tenantId: row.tenant_id, serverName: row.name };
}

/** Connect with the stored tokens and snapshot tools/list into `tools_cache`. */
async function cacheOAuthServerTools(row: { id: string; tenant_id: string; url: string }): Promise<void> {
  const { MCPClient } = await import("@mastra/mcp");
  // No seeded envelope: the storage must re-read the row to pick up the tokens
  // the exchange just persisted.
  const provider = await oauthProviderForInvoke({ id: row.id, tenant_id: row.tenant_id, url: row.url });
  const client = new MCPClient({
    id: `mcp-oauth-verify:${row.id}:${Date.now()}`,
    servers: { server: { url: new URL(row.url), authProvider: provider } },
  });
  try {
    const tools = await client.listTools();
    const names = Object.keys(tools);
    const cache = {
      tools: names.map((n) => ({
        name: n,
        description: (tools[n] as { description?: string })?.description ?? null,
      })),
      fetchedAt: new Date().toISOString(),
    };
    await supabaseAdmin()
      .from("agent_mcp_servers")
      .update({ tools_cache: cache })
      .eq("id", row.id)
      .eq("tenant_id", row.tenant_id);
  } finally {
    await client.disconnect().catch(() => {});
  }
}

type StoredTokens = {
  access_token?: string;
  token_type?: string;
  expires_in?: number;
  refresh_token?: string;
};

export type MintedMcpAccessToken =
  | { ok: true; accessToken: string; tokenType: string; expiresAt: number | null }
  /** `retryAfterSeconds` comes with a 503: the sign-in is fine, its server is busy. */
  | { ok: false; status: number; error: string; retryAfterSeconds?: number };

/** Renew an access token this long before it expires. */
const REFRESH_AHEAD_MS = 120_000;
/** An access token with less life left than this is not handed out. */
const MIN_TOKEN_LIFE_MS = 5_000;
/**
 * Envelope key: no renewal is tried before this time (ms since the epoch).
 * Set when the authorization server could not answer, so a turn's many MCP
 * requests don't each send it another token request.
 */
const REFRESH_PAUSED_UNTIL_KEY = "refresh_paused_until";

async function readStoredTokens(
  storage: OAuthStorage,
): Promise<{ tokens: StoredTokens | null; expiresAt: number | null }> {
  const raw = await storage.get("tokens");
  let tokens: StoredTokens | null = null;
  try {
    tokens = raw ? (JSON.parse(raw) as StoredTokens) : null;
  } catch {
    tokens = null;
  }
  const issuedAt = Number(await storage.get("tokens_issued_at"));
  const expiresAt =
    tokens?.expires_in && Number.isFinite(issuedAt) ? issuedAt + tokens.expires_in * 1000 : null;
  return { tokens, expiresAt };
}

/**
 * Per-agent / per-member resolution for runtime-lane MCP connections
 * (docs/plans/per-agent-auth.md, MCP lane). The runtime sends the `ref`
 * stored in its shared editor client config; that ref only identifies WHICH
 * server is meant — whose credentials to use is resolved here from the acting
 * agent and the person behind the request via `pickMcpConnectionRow`: the
 * agent's own row first; clones stop there; otherwise that person's own
 * legacy row. The referenced row itself is never used just because the config
 * points at it: it is whoever last set the server up, and handing it to
 * anyone who asks was the hole closed in docs/security/connection-fallback.md.
 *
 * Returns `null` when the scope resolves to "this agent has no usable
 * connection" (an unconnected clone, a request that names nobody, a person
 * with no connection of their own) — the mint maps that to a 404.
 */
async function resolveConnectionServerId(
  admin: ReturnType<typeof supabaseAdmin>,
  input: {
    serverId: string;
    tenantId: string;
    ownerUserId?: string | null;
    agentId?: string | null;
    agentIsClone?: boolean;
  },
): Promise<string | null> {
  if (!input.ownerUserId && !input.agentId) return null;
  const { data: refRow } = await admin
    .from("agent_mcp_servers")
    .select("lane, runtime_mcp_client_id, runtime_server_key, agent_id")
    .eq("id", input.serverId)
    .eq("tenant_id", input.tenantId)
    .maybeSingle<{
      lane: string | null;
      runtime_mcp_client_id: string | null;
      runtime_server_key: string | null;
      agent_id: string | null;
    }>();
  // Every MCP connection is in the runtime lane; anything else is not one this
  // resolution knows, so it answers nothing rather than the row as given.
  if (!refRow || refRow.lane !== "runtime" || !refRow.runtime_mcp_client_id) return null;

  let q = admin
    .from("agent_mcp_servers")
    .select("id, agent_id, owner_user_id")
    .eq("tenant_id", input.tenantId)
    .eq("lane", "runtime")
    .eq("runtime_mcp_client_id", refRow.runtime_mcp_client_id);
  q = refRow.runtime_server_key
    ? q.eq("runtime_server_key", refRow.runtime_server_key)
    : q.is("runtime_server_key", null);
  const { data: rows } = await q;
  // Someone who has left is not connected: their saved token is not handed out.
  const ownerUserId =
    input.ownerUserId && (await isCurrentMember(input.tenantId, input.ownerUserId)) ? input.ownerUserId : null;
  const picked = pickMcpConnectionRow(rows ?? [], {
    agentId: input.agentId,
    agentIsClone: input.agentIsClone,
    ownerUserId,
  });
  return picked?.id ?? null;
}

/**
 * Hand out a short-lived access token for an OAuth-connected MCP server row —
 * the runtime-lane half of the token split: refresh tokens never leave the
 * control plane; the runtime pulls access tokens here (via
 * /api/runtime/mcp-oauth/token) and injects them into its MCP requests.
 * Refreshes through the SDK when the stored token expires within the skew
 * window. A renewal the authorization server refuses (the grant or the client
 * is no longer accepted) flags the row for reconnect. One it could not answer
 * (a 429, a 5xx, no answer) leaves the row active: the token on file is handed
 * out while it lasts, then the answer is a 503 that says when to try again
 * (`src/lib/mcp/token-refresh.ts`).
 */
export async function mintMcpAccessToken(input: {
  serverId: string;
  tenantId: string;
  /**
   * The person behind the request (legacy per-member key). When set and no
   * per-agent row wins, their own legacy connection to the same server
   * answers. Omitted with no agent ⇒ nothing answers.
   */
  ownerUserId?: string | null;
  /**
   * The acting AGENT (per-agent auth). Its own connection row wins over every
   * fallback; for clones (`agentIsClone`) it is the ONLY acceptable row — an
   * unconnected clone mints nothing rather than inheriting its source's
   * credentials.
   */
  agentId?: string | null;
  agentIsClone?: boolean;
}): Promise<MintedMcpAccessToken> {
  const admin = supabaseAdmin();
  const serverId = await resolveConnectionServerId(admin, input);
  if (!serverId) {
    return {
      ok: false,
      status: 404,
      error: "this agent has no connection to this MCP server yet",
    };
  }
  const { data: row } = await admin
    .from("agent_mcp_servers")
    .select("id, tenant_id, url, auth_type, oauth_status, oauth_data_enc")
    .eq("id", serverId)
    .eq("tenant_id", input.tenantId)
    .maybeSingle<OAuthServerRow & { auth_type: string; oauth_status: string | null }>();
  if (!row || row.auth_type !== "oauth" || !row.url) {
    return { ok: false, status: 404, error: "unknown OAuth MCP connection" };
  }
  if (row.oauth_status !== "active") {
    return { ok: false, status: 409, error: "this MCP server needs to be reconnected" };
  }

  const storage = new DbOAuthStorage(row.id, row.tenant_id, row.oauth_data_enc);
  let { tokens, expiresAt } = await readStoredTokens(storage);
  if (!tokens?.access_token) {
    return { ok: false, status: 409, error: "this MCP server needs to be reconnected" };
  }

  // Refresh ahead of expiry so the token the runtime caches stays valid for
  // the whole skew window.
  if (expiresAt !== null && expiresAt < Date.now() + REFRESH_AHEAD_MS) {
    const pausedUntil = Number(await storage.get(REFRESH_PAUSED_UNTIL_KEY));
    let busyUntil = Number.isFinite(pausedUntil) && pausedUntil > Date.now() ? pausedUntil : null;
    // Where the tokens are read from afterwards: this request's own copy,
    // unless the renewal was turned away (then the row is read again, below).
    let latest: OAuthStorage = storage;
    if (busyUntil === null) {
      const provider = await buildMcpOAuthProvider({
        redirectUrl: (await storage.get("redirect_url")) ?? mcpOAuthCallbackUrl(serverEnv().appUrl ?? "http://localhost:3000"),
        storage,
        serverUrl: row.url,
        // A redirect means silent refresh is impossible — surface "reconnect".
        onRedirect: () => {
          throw new Error("reauthorization required");
        },
      });
      const outcome = await refreshMcpTokens(provider, { serverUrl: row.url, scope: await storage.get("scope") });
      if (outcome.kind === "reconnect") {
        await setOAuthFields(row.id, row.tenant_id, {
          oauth_status: "error",
          oauth_error: `Token refresh failed: ${outcome.reason.slice(0, 400)}`,
        });
        return { ok: false, status: 409, error: "this MCP server needs to be reconnected" };
      }
      if (outcome.kind === "busy") {
        busyUntil = Date.now() + outcome.retryAfterMs;
        console.warn(
          `[mcp-oauth] token renewal for ${row.id} was not answered (${outcome.status ?? "no response"}); connection left active, next try in ${Math.round(outcome.retryAfterMs / 1000)}s`,
        );
        // A fresh read of the row, not this request's copy: another request
        // may have renewed the tokens meanwhile, and its write must survive.
        const reread = new DbOAuthStorage(row.id, row.tenant_id);
        await reread.set(REFRESH_PAUSED_UNTIL_KEY, String(busyUntil)).catch((err: unknown) => {
          console.warn("[mcp-oauth] could not save the renewal pause", err instanceof Error ? err.message : err);
        });
        latest = reread;
      }
    }
    ({ tokens, expiresAt } = await readStoredTokens(latest));
    if (!tokens?.access_token) {
      return { ok: false, status: 409, error: "this MCP server needs to be reconnected" };
    }
    if (busyUntil !== null && expiresAt !== null && expiresAt < Date.now() + MIN_TOKEN_LIFE_MS) {
      const retryAfterSeconds = Math.max(1, Math.ceil((busyUntil - Date.now()) / 1000));
      return {
        ok: false,
        status: 503,
        retryAfterSeconds,
        error:
          "The sign-in service of this MCP server is busy and could not renew the access token just now. " +
          `The connection is still signed in, so nobody needs to reconnect. Try again in about ${retryAfterSeconds} seconds.`,
      };
    }
  }

  return {
    ok: true,
    accessToken: tokens.access_token,
    // The runtime builds `Authorization: <tokenType> <token>` from this; a
    // lowercase `bearer` is refused by strict servers (see authorizationScheme).
    tokenType: authorizationScheme(tokens.token_type),
    expiresAt,
  };
}

/**
 * The authProvider an invoke-time MCPClient uses for an OAuth-connected
 * server. Serves stored tokens; the SDK transparently refreshes on 401/expiry
 * and the refreshed tokens persist through the row-backed storage. If the SDK
 * concludes only a user redirect can fix auth, mark the row so the UI shows
 * "reconnect" — the connect attempt itself then fails with UnauthorizedError.
 */
/**
 * Find or create THE AGENT'S OWN connection row for one runtime MCP client's
 * server (per-agent auth). Per-agent rows keep `owner_user_id` NULL (that
 * column stays the legacy per-member key) and record the connector in
 * `connected_by_user_id` (audit only).
 *
 * A fresh row is seeded from an existing row for the same (client, server)
 * when one exists — name, url, and the NON-SECRET OAuth client config
 * (`scope`, `preregistered_client`) so a server without dynamic client
 * registration can run consent without re-entering the client id. Tokens,
 * PKCE verifiers, and the rest of the envelope are never copied: the whole
 * point of the per-agent row is that the agent starts unconnected.
 */
export async function ensureAgentScopedMcpConnection(input: {
  tenantId: string;
  clientId: string;
  serverKey: string;
  agentId: string;
  connectedByUserId: string;
  /** Fallbacks when no sibling row exists to seed from (e.g. catalog data). */
  name?: string;
  url?: string;
}): Promise<{
  id: string;
  url: string | null;
  /** True when this call created the row (vs found the agent's existing one). */
  created: boolean;
  /** Envelope keys copied from a sibling (`scope`, `preregistered_client`). */
  seededKeys: string[];
}> {
  const admin = supabaseAdmin();
  const { data: own } = await admin
    .from("agent_mcp_servers")
    .select("id, url")
    .eq("tenant_id", input.tenantId)
    .eq("lane", "runtime")
    .eq("runtime_mcp_client_id", input.clientId)
    .eq("runtime_server_key", input.serverKey)
    .eq("agent_id", input.agentId)
    .maybeSingle<{ id: string; url: string | null }>();
  if (own) return { ...own, created: false, seededKeys: [] };

  const { data: siblings } = await admin
    .from("agent_mcp_servers")
    .select("id, name, url, agent_id, oauth_data_enc")
    .eq("tenant_id", input.tenantId)
    .eq("lane", "runtime")
    .eq("runtime_mcp_client_id", input.clientId)
    .eq("runtime_server_key", input.serverKey);
  // Prefer a legacy/shared sibling as the seed; any sibling (another agent's
  // row) still donates only non-secret config.
  const seed =
    (siblings ?? []).find((r) => !r.agent_id) ?? (siblings ?? [])[0] ?? null;

  const url = seed?.url ?? input.url ?? null;
  if (!url) {
    throw new Error("no OAuth connection for this MCP client");
  }
  let seededEnvelope: EncryptedEnvelope | null = null;
  const seededKeys: string[] = [];
  if (seed?.oauth_data_enc) {
    const map = decryptMap(seed.oauth_data_enc as EncryptedEnvelope);
    const kept: Record<string, string> = {};
    for (const key of ["scope", "preregistered_client"]) {
      if (map[key]) {
        kept[key] = map[key];
        seededKeys.push(key);
      }
    }
    if (Object.keys(kept).length > 0) seededEnvelope = encryptJson(kept);
  }

  const { data: created, error } = await admin
    .from("agent_mcp_servers")
    .insert({
      tenant_id: input.tenantId,
      agent_id: input.agentId,
      connected_by_user_id: input.connectedByUserId,
      owner_user_id: null,
      lane: "runtime",
      name: seed?.name ?? input.name ?? input.clientId,
      transport: "http",
      url,
      auth_type: "oauth",
      oauth_status: "pending",
      runtime_mcp_client_id: input.clientId,
      runtime_server_key: input.serverKey,
      ...(seededEnvelope ? { oauth_data_enc: seededEnvelope } : {}),
    })
    .select("id, url")
    .single<{ id: string; url: string | null }>();
  if (error || !created) {
    throw new Error(error?.message ?? "could not create the agent's MCP connection");
  }
  return { ...created, created: true, seededKeys };
}

/**
 * Disconnect an agent's OAuth grant for one runtime MCP client — the 切断
 * action on the connections checklist, mirroring the other lanes. Strips the
 * SECRET half of the envelope (`tokens`, `tokens_issued_at`, `code_verifier`)
 * while keeping the client registration (`client_info`, `scope`,
 * `preregistered_client`) so a later sign-in re-consents without
 * re-registering, then flips the row to `pending` and drops the cached tool
 * list. The runtime's short-lived pulled access token dies on its own expiry.
 *
 * `serverKey` narrows when provided; without it every runtime row of the
 * client for this agent is cleared (a client has one server in practice).
 * Returns how many rows were cleared — 0 means there was nothing to
 * disconnect (already clean), which callers treat as success.
 */
export async function disconnectAgentMcpConnection(input: {
  tenantId: string;
  clientId: string;
  serverKey?: string;
  agentId: string;
}): Promise<{ cleared: number }> {
  const admin = supabaseAdmin();
  let query = admin
    .from("agent_mcp_servers")
    .select("id, oauth_data_enc")
    .eq("tenant_id", input.tenantId)
    .eq("lane", "runtime")
    .eq("runtime_mcp_client_id", input.clientId)
    .eq("agent_id", input.agentId);
  if (input.serverKey) query = query.eq("runtime_server_key", input.serverKey);
  const { data: rows, error } = await query;
  if (error) throw new Error(error.message);

  let cleared = 0;
  for (const row of rows ?? []) {
    const map = decryptMap((row.oauth_data_enc as EncryptedEnvelope | null) ?? null);
    for (const key of ["tokens", "tokens_issued_at", "code_verifier"]) {
      delete map[key];
    }
    const envelope = Object.keys(map).length > 0 ? encryptJson(map) : null;
    const { error: upError } = await admin
      .from("agent_mcp_servers")
      .update({
        oauth_data_enc: envelope,
        oauth_status: "pending",
        oauth_error: null,
        oauth_state: null,
        tools_cache: null,
      })
      .eq("id", row.id)
      .eq("tenant_id", input.tenantId);
    if (upError) throw new Error(upError.message);
    cleared += 1;
  }
  return { cleared };
}

export async function oauthProviderForInvoke(row: {
  id: string;
  tenant_id: string;
  /** The server's URL; see `buildMcpOAuthProvider`'s `serverUrl`. */
  url?: string;
  /** Seed the storage with an already-loaded envelope (saves a read). Omit to lazy-load fresh. */
  oauth_data_enc?: EncryptedEnvelope | null;
}): Promise<MCPOAuthClientProvider> {
  const origin = serverEnv().appUrl ?? "http://localhost:3000";
  const storage =
    row.oauth_data_enc === undefined
      ? new DbOAuthStorage(row.id, row.tenant_id)
      : new DbOAuthStorage(row.id, row.tenant_id, row.oauth_data_enc);
  const redirectUrl = (await storage.get("redirect_url")) ?? mcpOAuthCallbackUrl(origin);
  return buildMcpOAuthProvider({
    redirectUrl,
    storage,
    serverUrl: row.url,
    onRedirect: async () => {
      await setOAuthFields(row.id, row.tenant_id, {
        oauth_status: "error",
        oauth_error: "Authorization expired — reconnect this MCP server.",
      });
    },
  });
}

export type AgentMcpConsentStart =
  | { ok: true; ref: string; status: "active" }
  | { ok: true; ref: string; status: "redirect"; authorizationUrl: string }
  | { ok: false; stage: "ensure" | "start"; error: string };

/**
 * Start (or silently repair) the OAuth consent for ONE agent's connection to
 * a runtime MCP client's server — the shared core behind both entry points:
 * the Connections-tab Sign in / Reconnect button and the in-chat
 * `mcp_auth_setup` tool. Ensures the agent's own row (per-agent auth: a clone
 * authorizing here never touches its source's credentials), then runs the SDK
 * auth flow: a silent token refresh yields `active` with no user action;
 * otherwise the caller gets the consent URL to put in front of the user.
 *
 * The CALLER is responsible for authorization (the acting user must be
 * allowed to manage this agent's connections).
 */
export async function startAgentMcpConsent(input: {
  tenantId: string;
  clientId: string;
  serverKey?: string;
  agentId: string;
  connectedByUserId: string;
  origin: string;
}): Promise<AgentMcpConsentStart> {
  const catalog = getMcpCatalogEntry(input.clientId);
  let row: { id: string; url: string | null; created: boolean; seededKeys: string[] };
  try {
    row = await ensureAgentScopedMcpConnection({
      tenantId: input.tenantId,
      clientId: input.clientId,
      serverKey: input.serverKey || input.clientId,
      agentId: input.agentId,
      connectedByUserId: input.connectedByUserId,
      name: catalog?.name,
      url: catalog?.url,
    });
  } catch (err) {
    return {
      ok: false,
      stage: "ensure",
      error: err instanceof Error ? err.message : String(err),
    };
  }
  if (!row.url) {
    return { ok: false, stage: "ensure", error: "no OAuth connection for this MCP client" };
  }

  // Talent pre-creates a pending row before consent. It needs the catalog
  // scope too, while a scope already saved by the member always wins.
  const defaultScope = catalog?.url === row.url ? catalog?.defaultScopes : undefined;
  const platformCreds =
    row.created && !row.seededKeys.includes("preregistered_client") && catalog?.platformClient
      ? resolvePlatformClient(catalog.platformClient)
      : null;

  try {
    const started = await startMcpOAuth({
      serverId: row.id,
      tenantId: input.tenantId,
      serverUrl: row.url,
      origin: input.origin,
      defaultScope,
      clientId: platformCreds?.clientId,
      clientSecret: platformCreds?.clientSecret,
      clientAuthMethod: catalog?.dcrClientAuthMethod,
    });
    return started.status === "redirect"
      ? { ok: true, ref: row.id, status: "redirect", authorizationUrl: started.authorizationUrl }
      : { ok: true, ref: row.id, status: "active" };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await supabaseAdmin()
      .from("agent_mcp_servers")
      .update({ oauth_status: "error", oauth_error: message.slice(0, 500), oauth_state: null })
      .eq("id", row.id);
    return { ok: false, stage: "start", error: message };
  }
}
