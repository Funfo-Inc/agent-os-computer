import "server-only";

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { serverEnv } from "@/env";
import { isCurrentMember } from "@/lib/agents/ownership";
import { oauthCallbackUrl } from "@/lib/oauth/callback-url";
import { supabaseAdmin } from "@/lib/supabase/server";

import { decryptJson, encryptJson, requireSigningKey, type EncryptedEnvelope } from "./crypto";
import type { OAuthStart } from "@/lib/oauth/callback-rules";

/**
 * Google Business Profile (GBP) OAuth — control-plane half.
 *
 * Mirrors freee-oauth.ts exactly: a standard authorization-code + refresh flow
 * with the platform-level Google app (GOOGLE_BUSINESS_OAUTH_CLIENT_ID/_SECRET).
 * The refresh token is stored encrypted on the control plane; the runtime pulls
 * short-lived access tokens from /api/runtime/gbp/token.
 *
 * Credential scoping (docs/plans/per-agent-auth.md): connections belong to the
 * AGENT — rows keyed (tenant_id, provider='gbp', agent_id), with
 * `connected_by_user_id` recording who performed the OAuth dance (audit only).
 * Legacy per-member rows (keyed owner_user_id, agent_id NULL) remain readable:
 * every lookup tries the agent row first, then falls back to the member row
 * of the person named, so pre-existing connections keep working for their
 * own person and migrate lazily on reconnect. Naming nobody finds no member
 * row (docs/security/connection-fallback.md).
 *
 * The signed `state` carries the target scope so the callback runs with no
 * session — it works in a first-party top-level popup.
 */

const PROVIDER = "gbp";

const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
// `openid email` rides along so the callback can resolve WHICH Google account
// was linked (`fetchGoogleEmail` → `account_email`, surfaced in the chat UI's
// connection status). Without them the userinfo call 401s and the email stays
// null. Connections made before these scopes were added need one reconnect to
// capture the email — a refreshed token keeps its original grant.
const GBP_SCOPE = "openid email https://www.googleapis.com/auth/business.manage";

const REFRESH_SKEW_MS = 120_000;

function clientId(): string | undefined {
  return serverEnv().googleBusinessOauthClientId ?? undefined;
}
function clientSecret(): string | undefined {
  return serverEnv().googleBusinessOauthClientSecret ?? undefined;
}
export function gbpOauthConfigured(): boolean {
  return Boolean(clientId() && clientSecret());
}
function redirectUri(): string {
  return oauthCallbackUrl("/api/gbp/oauth/callback");
}
function stateSecret(): string {
  return requireSigningKey();
}

// --- signed state ----------------------------------------------------------
//
// Two payload shapes (all segments are UUIDs or base64url, so `.` is safe):
//   member (legacy): `tenantId.ownerUserId.nonce`
//   agent:           `agent.tenantId.agentId.connectedBy.nonce`
// The literal `agent` tag can't collide with a tenant UUID, so the two parse
// unambiguously; in-flight legacy states keep verifying across the deploy.

const AGENT_STATE_TAG = "agent";

type ParsedState =
  | { kind: "member"; tenantId: string; ownerUserId: string; nonce: string }
  | { kind: "agent"; tenantId: string; agentId: string; connectedBy: string; nonce: string };

function signPayload(payload: string): string {
  const sig = createHmac("sha256", stateSecret()).update(payload).digest("base64url");
  return `${Buffer.from(payload).toString("base64url")}.${sig}`;
}

function signMemberState(tenantId: string, ownerUserId: string, nonce: string): string {
  return signPayload(`${tenantId}.${ownerUserId}.${nonce}`);
}

function signAgentState(
  tenantId: string,
  agentId: string,
  connectedBy: string,
  nonce: string,
): string {
  return signPayload(`${AGENT_STATE_TAG}.${tenantId}.${agentId}.${connectedBy}.${nonce}`);
}

function verifyState(state: string): ParsedState | null {
  const dot = state.lastIndexOf(".");
  if (dot <= 0) return null;
  const b64 = state.slice(0, dot);
  const sig = state.slice(dot + 1);
  let payload: string;
  try {
    payload = Buffer.from(b64, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const expected = createHmac("sha256", stateSecret()).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const parts = payload.split(".");
  if (parts.length === 5 && parts[0] === AGENT_STATE_TAG && parts.every(Boolean)) {
    return {
      kind: "agent",
      tenantId: parts[1]!,
      agentId: parts[2]!,
      connectedBy: parts[3]!,
      nonce: parts[4]!,
    };
  }
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
  return { kind: "member", tenantId: parts[0], ownerUserId: parts[1], nonce: parts[2] };
}

/**
 * What a callback's `state` says about its connection, for the checks every
 * callback makes before it saves a token (`oauth/callback-gate.ts`). Null when
 * the state is not one this app signed.
 */
export function peekGbpOAuthState(state: string): OAuthStart | null {
  const parsed = verifyState(state);
  if (!parsed) return null;
  return parsed.kind === "agent"
    ? { provider: PROVIDER, tenantId: parsed.tenantId, agentId: parsed.agentId, starterUserId: parsed.connectedBy }
    : { provider: PROVIDER, tenantId: parsed.tenantId, agentId: null, starterUserId: parsed.ownerUserId };
}

type CredsRow = {
  id: string;
  oauth_data_enc: EncryptedEnvelope | null;
  account_email: string | null;
  status: "pending" | "active" | "error" | null;
  error: string | null;
};

/**
 * The person whose own connection (a row from before connections belonged to
 * agents) an operation targets: only ever the person it names. Nobody named
 * means nobody's connection, never the agent computer's owner's
 * (docs/security/connection-fallback.md).
 */
function requireOwner(ownerUserId: string | null): string {
  if (!ownerUserId) throw new Error("gbp: connecting a person's own account needs that person");
  return ownerUserId;
}

/**
 * Which credential row an operation targets (docs/plans/per-agent-auth.md):
 * `agentId` is the per-agent connection and WINS when its row exists;
 * `ownerUserId` keys the legacy per-member fallback row: that person's own,
 * and null means none.
 */
export type GbpCredentialScope = {
  agentId?: string | null;
  ownerUserId?: string | null;
};

export type GbpCredentialSource = "agent" | "member";

/**
 * Dual-read row resolution: the agent's own row first, then the legacy member
 * row. Returns null when neither exists. `select` must include whatever fields
 * the caller reads — the cast is on the caller's Pick type.
 */
async function findCredsRow<Fields>(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  scope: GbpCredentialScope,
  select: string,
): Promise<{ row: Fields; source: GbpCredentialSource } | null> {
  if (scope.agentId) {
    const { data } = await admin
      .from("tenant_llm_oauth_creds")
      .select(select)
      .eq("tenant_id", tenantId)
      .eq("provider", PROVIDER)
      .eq("agent_id", scope.agentId)
      .maybeSingle<Fields>();
    if (data) return { row: data, source: "agent" };
  }
  // Only the person named behind the request, and only while they are a
  // member. A request that names nobody (a chat-channel turn, a visitor,
  // another product's conversation) gets no one's account: it used to get the
  // agent computer owner's (docs/security/connection-fallback.md).
  const owner = scope.ownerUserId ?? null;
  if (!owner || !(await isCurrentMember(tenantId, owner))) return null;
  const { data } = await admin
    .from("tenant_llm_oauth_creds")
    .select(select)
    .eq("tenant_id", tenantId)
    .eq("provider", PROVIDER)
    .eq("owner_user_id", owner)
    .is("agent_id", null)
    .maybeSingle<Fields>();
  return data ? { row: data, source: "member" } : null;
}

type StoredGbpState = {
  refresh_token?: string;
  access_token?: string;
  expires_in?: number;
  tokens_issued_at?: number;
  oauth_state?: string;
};

function decryptState(envelope: EncryptedEnvelope | null): StoredGbpState {
  if (!envelope) return {};
  try {
    return decryptJson<StoredGbpState>(envelope);
  } catch {
    return {};
  }
}

// --- start -----------------------------------------------------------------

export async function startGbpConnect(input: {
  tenantId: string;
  ownerUserId: string | null;
  /** Per-agent connect: bind the credential to this agent (the doctrine model). */
  agentId?: string | null;
  /** Who is performing the OAuth dance — audit stamp on the per-agent row. */
  connectedBy?: string | null;
}): Promise<{ authUrl: string }> {
  if (!gbpOauthConfigured()) {
    throw new Error(
      "Google Business Profile is not configured (set GOOGLE_BUSINESS_OAUTH_CLIENT_ID / _SECRET).",
    );
  }
  const nonce = randomBytes(16).toString("base64url");
  let state: string;
  if (input.agentId) {
    const connectedBy = input.connectedBy ?? input.ownerUserId;
    if (!connectedBy) {
      throw new Error("gbp: a per-agent connect requires the connecting user");
    }
    state = signAgentState(input.tenantId, input.agentId, connectedBy, nonce);
    // Per-agent rows keep owner_user_id NULL — that column is the LEGACY
    // per-member key, and leaving it null keeps this row out of every legacy
    // lookup (and out of the legacy unique index's way).
    const { error } = await supabaseAdmin()
      .from("tenant_llm_oauth_creds")
      .upsert(
        {
          tenant_id: input.tenantId,
          agent_id: input.agentId,
          owner_user_id: null,
          connected_by_user_id: connectedBy,
          provider: PROVIDER,
          oauth_data_enc: encryptJson({ oauth_state: nonce }),
          status: "pending",
          error: null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "tenant_id,provider,agent_id" },
      );
    if (error) throw new Error(`gbp connect start failed: ${error.message}`);
  } else {
    const ownerUserId = requireOwner(input.ownerUserId);
    state = signMemberState(input.tenantId, ownerUserId, nonce);
    const { error } = await supabaseAdmin()
      .from("tenant_llm_oauth_creds")
      .upsert(
        {
          tenant_id: input.tenantId,
          owner_user_id: ownerUserId,
          provider: PROVIDER,
          oauth_data_enc: encryptJson({ oauth_state: nonce }),
          status: "pending",
          error: null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "tenant_id,provider,owner_user_id" },
      );
    if (error) throw new Error(`gbp connect start failed: ${error.message}`);
  }

  const authUrl = new URL(GOOGLE_AUTHORIZE_URL);
  authUrl.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId()!,
    redirect_uri: redirectUri(),
    scope: GBP_SCOPE,
    state,
    // offline + consent are required to receive a refresh token every time.
    access_type: "offline",
    prompt: "consent",
    // No `include_granted_scopes`: Google counts grants per Cloud project, and
    // this client shares the verified project with Gina's and YouTube's. Folding
    // in what the person granted them would widen Ray's token past Business
    // Profile, and Google refuses the request outright when that brings
    // `drive.file` and the YouTube scopes together ("scopes that cannot be
    // requested together", seen 2026-11-26). The YouTube and Google Ads clients
    // leave it out for the same reason.
  }).toString();

  return { authUrl: authUrl.toString() };
}

// --- callback --------------------------------------------------------------

export type GbpComplete =
  | { ok: true; tenantId: string }
  | { ok: false; error: string };

export async function completeGbpOAuth(input: {
  code: string;
  state: string;
}): Promise<GbpComplete> {
  const parsed = verifyState(input.state);
  if (!parsed) return { ok: false, error: "invalid or tampered state" };
  const admin = supabaseAdmin();
  const pendingQuery = admin
    .from("tenant_llm_oauth_creds")
    .select("id, oauth_data_enc, status")
    .eq("tenant_id", parsed.tenantId)
    .eq("provider", PROVIDER);
  const { data: row } = await (parsed.kind === "agent"
    ? pendingQuery.eq("agent_id", parsed.agentId)
    : pendingQuery.eq("owner_user_id", parsed.ownerUserId)
  ).maybeSingle<Pick<CredsRow, "id" | "oauth_data_enc" | "status">>();
  if (!row) return { ok: false, error: "connection was not started" };

  const pending = decryptState(row.oauth_data_enc);
  if (!pending.oauth_state || pending.oauth_state !== parsed.nonce) {
    return { ok: false, error: "state does not match a pending connection" };
  }

  const exchanged = await exchangeCode(input.code);
  if (!exchanged.ok) {
    await admin
      .from("tenant_llm_oauth_creds")
      .update({
        status: "error",
        error: `Sign-in failed: ${exchanged.error.slice(0, 300)}`,
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id);
    return { ok: false, error: exchanged.error };
  }

  const email = await fetchGoogleEmail(exchanged.accessToken);

  const { error } = await admin
    .from("tenant_llm_oauth_creds")
    .update({
      oauth_data_enc: encryptJson({
        refresh_token: exchanged.refreshToken,
        access_token: exchanged.accessToken,
        expires_in: exchanged.expiresIn,
        tokens_issued_at: Date.now(),
      }),
      account_email: email ?? null,
      status: "active",
      error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id);
  if (error) return { ok: false, error: error.message };

  return { ok: true, tenantId: parsed.tenantId };
}

type ExchangeResult =
  | { ok: true; accessToken: string; refreshToken: string; expiresIn?: number }
  | { ok: false; error: string };

async function exchangeCode(code: string): Promise<ExchangeResult> {
  let res: Response;
  try {
    res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri(),
        client_id: clientId()!,
        client_secret: clientSecret()!,
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  const text = await res.text();
  if (!res.ok) return { ok: false, error: `${res.status} ${text.slice(0, 300)}` };
  let json: { access_token?: string; refresh_token?: string; expires_in?: number };
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: "token response was not JSON" };
  }
  if (!json.access_token || !json.refresh_token) {
    // Without a refresh token (e.g. user previously consented) we can't mint
    // later; force a fresh consent. prompt=consent above should prevent this.
    return { ok: false, error: "token response missing access or refresh token" };
  }
  return {
    ok: true,
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresIn: json.expires_in,
  };
}

async function fetchGoogleEmail(accessToken: string): Promise<string | undefined> {
  try {
    const res = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return undefined;
    const body = (await res.json()) as { email?: string };
    return body.email;
  } catch {
    return undefined;
  }
}

// --- status / disconnect ---------------------------------------------------

export type GbpStatus = {
  status: "disconnected" | "pending" | "active" | "error";
  accountEmail: string | null;
  error: string | null;
  /** Which row answered: the agent's own connection or a legacy member row. */
  source: GbpCredentialSource | null;
};

export async function getGbpStatus(
  tenantId: string,
  scope: GbpCredentialScope,
): Promise<GbpStatus> {
  const found = await findCredsRow<Pick<CredsRow, "status" | "account_email" | "error">>(
    supabaseAdmin(),
    tenantId,
    scope,
    "status, account_email, error",
  );
  if (!found) return { status: "disconnected", accountEmail: null, error: null, source: null };
  return {
    status: (found.row.status ?? "disconnected") as GbpStatus["status"],
    accountEmail: found.row.account_email,
    error: found.row.error,
    source: found.source,
  };
}

export async function disconnectGbp(
  tenantId: string,
  scope: GbpCredentialScope,
): Promise<void> {
  const admin = supabaseAdmin();
  if (scope.agentId) {
    const { data, error } = await admin
      .from("tenant_llm_oauth_creds")
      .delete()
      .eq("tenant_id", tenantId)
      .eq("provider", PROVIDER)
      .eq("agent_id", scope.agentId)
      .select("id");
    if (error) throw new Error(`gbp disconnect failed: ${error.message}`);
    if ((data ?? []).length > 0) return;
    // No per-agent row — fall through to the legacy member delete so
    // "disconnect" on a fallback-connected card behaves like it always has.
  }
  // Only the named person's own row; naming nobody removes nothing more.
  if (!scope.ownerUserId) return;
  const owner = scope.ownerUserId;
  const { error } = await admin
    .from("tenant_llm_oauth_creds")
    .delete()
    .eq("tenant_id", tenantId)
    .eq("provider", PROVIDER)
    .eq("owner_user_id", owner);
  if (error) throw new Error(`gbp disconnect failed: ${error.message}`);
}

// --- mint ------------------------------------------------------------------

export type MintedGbpToken =
  | { ok: true; accessToken: string; expiresAt: number | null }
  | { ok: false; status: number; error: string };

export async function mintGbpAccessToken(
  tenantId: string,
  scope: GbpCredentialScope,
): Promise<MintedGbpToken> {
  const admin = supabaseAdmin();
  const found = await findCredsRow<Pick<CredsRow, "id" | "oauth_data_enc" | "status">>(
    admin,
    tenantId,
    scope,
    "id, oauth_data_enc, status",
  );
  if (!found) return { ok: false, status: 404, error: "no gbp connection" };
  const row = found.row;
  if (row.status !== "active") {
    return { ok: false, status: 409, error: "the Google Business Profile connection needs to be reconnected" };
  }

  const tokens = decryptState(row.oauth_data_enc);
  if (!tokens.refresh_token) {
    return { ok: false, status: 409, error: "the Google Business Profile connection needs to be reconnected" };
  }

  const issuedAt = tokens.tokens_issued_at ?? 0;
  let expiresAt = tokens.expires_in && issuedAt ? issuedAt + tokens.expires_in * 1000 : null;
  let accessToken = tokens.access_token ?? null;

  if (!accessToken || expiresAt === null || expiresAt < Date.now() + REFRESH_SKEW_MS) {
    const refreshed = await refreshTokens(tokens.refresh_token);
    if (!refreshed.ok) {
      await admin
        .from("tenant_llm_oauth_creds")
        .update({
          status: "error",
          error: `Token refresh failed: ${refreshed.error.slice(0, 400)}`,
          updated_at: new Date().toISOString(),
        })
        .eq("id", row.id);
      return { ok: false, status: 409, error: "the Google Business Profile connection needs to be reconnected" };
    }
    await admin
      .from("tenant_llm_oauth_creds")
      .update({
        oauth_data_enc: encryptJson({
          // Google keeps the refresh token across refreshes; reuse the stored one.
          refresh_token: refreshed.refreshToken ?? tokens.refresh_token,
          access_token: refreshed.accessToken,
          expires_in: refreshed.expiresIn,
          tokens_issued_at: Date.now(),
        }),
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id);
    accessToken = refreshed.accessToken;
    expiresAt = refreshed.expiresIn ? Date.now() + refreshed.expiresIn * 1000 : null;
  }

  if (!accessToken) {
    return { ok: false, status: 409, error: "the Google Business Profile connection needs to be reconnected" };
  }
  return { ok: true, accessToken, expiresAt };
}

type RefreshResult =
  | { ok: true; accessToken: string; refreshToken?: string; expiresIn?: number }
  | { ok: false; error: string };

async function refreshTokens(refreshToken: string): Promise<RefreshResult> {
  let res: Response;
  try {
    res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId()!,
        client_secret: clientSecret()!,
        refresh_token: refreshToken,
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  const text = await res.text();
  if (!res.ok) return { ok: false, error: `${res.status} ${text.slice(0, 300)}` };
  try {
    const json = JSON.parse(text) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!json.access_token) return { ok: false, error: "refresh response had no access_token" };
    return {
      ok: true,
      accessToken: json.access_token,
      refreshToken: json.refresh_token,
      expiresIn: json.expires_in,
    };
  } catch {
    return { ok: false, error: "refresh response was not JSON" };
  }
}
