import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

import { serverEnv } from "@/env";
import { isCurrentMember } from "@/lib/agents/ownership";
import { oauthCallbackUrl } from "@/lib/oauth/callback-url";
import { supabaseAdmin } from "@/lib/supabase/server";

import {
  GWS_OWN_APP,
  GWS_SCOPE_SETS,
  gwsOauthAppForScope,
  gwsOauthClientFromEnv,
  storedGwsIssuer,
  type GwsIssuer,
  type GwsOauthApp,
  type GwsScopeSet,
} from "@/lib/connections/gws-scope";

import {
  failGoogleSignIn, finishGoogleSignIn, googleSignInNonce, googleSignInTime, startGoogleSignIn,
  type GoogleSignInRow,
} from "./google-sign-in";
import { decryptJson, encryptJson, requireSigningKey, type EncryptedEnvelope } from "./crypto";
import {
  googleApisTurnedOff,
  ownGoogleApp,
  usesOwnGoogleApp,
} from "./google-own-app";
import type { OAuthStart } from "@/lib/oauth/callback-rules";

/**
 * Google Workspace (gws) OAuth — control-plane half.
 *
 * Mirrors gbp-oauth.ts exactly (which mirrors freee-oauth.ts): a standard
 * authorization-code + refresh flow with a platform-level Google OAuth client.
 * The refresh token is stored encrypted on the control plane; the runtime
 * pulls short-lived access tokens from /api/runtime/gws/token and hands them
 * to the `gws` CLI via GOOGLE_WORKSPACE_CLI_TOKEN — the refresh token never
 * reaches the runtime.
 *
 * Credential scoping (docs/plans/per-agent-auth.md): connections belong to the
 * AGENT — rows keyed (tenant_id, provider='gws', agent_id), with
 * `connected_by_user_id` recording who performed the OAuth dance (audit only).
 * The member-keyed shape (agent_id NULL, owner_user_id set) exists only for
 * parity with the shared dual-read helpers; gws never had a per-member era,
 * so in practice every row is an agent row.
 *
 * Two Google apps sign in through this lane (`GwsOauthApp` in
 * src/lib/connections/gws-scope.ts). Sam's `workspace` app is
 * GOOGLE_WORKSPACE_OAUTH_CLIENT_ID / _SECRET, with no fallback; it is never
 * submitted for verification, and a Workspace organization trusts it from its
 * Admin console. Gina's `calendar-docs` preset goes through her own, verified app,
 * GOOGLE_CALENDAR_DOCS_OAUTH_CLIENT_ID / _SECRET, with no fallback. The row
 * records which app issued its refresh token (`oauth_app`), because only that
 * client can refresh it.
 *
 * The Mac app uses neither: every preset signs in through the person's own
 * Google app (`google-own-app.ts`, issuer `own`), saved once on the agent
 * computer. A cloud agent computer can do the same: once an owner or admin
 * saves its own app, every new connection there signs in through it. The row
 * also records that client's id, because the app can be replaced or removed,
 * and a connection made with the old one has to be redone.
 *
 * The signed `state` carries the target scope so the callback runs with no
 * session — it works in a first-party top-level popup.
 */

const PROVIDER = "gws";

const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
// Consent presets live in the client-safe src/lib/connections/gws-scope.ts
// (`workspace`, `sheets`, and Gina's verified `calendar-docs`). The refresh
// token carries whatever was granted, so the mint path below is
// preset-agnostic; widening an agent's duties later just means one reconnect
// with the wider preset.
export { isGwsScopeSet, type GwsScopeSet } from "@/lib/connections/gws-scope";

const REFRESH_SKEW_MS = 120_000;

type OauthClient = { id: string; secret: string };

/** The OAuth client of one of the lane's two Google apps, or null when unset. */
function oauthClient(app: GwsOauthApp): OauthClient | null {
  return gwsOauthClientFromEnv(app, serverEnv());
}

export function gwsOauthConfigured(app: GwsOauthApp = "workspace"): boolean {
  return oauthClient(app) !== null;
}

const NOT_CONFIGURED: Record<GwsIssuer, string> = {
  workspace:
    "Google Workspace is not configured (set GOOGLE_WORKSPACE_OAUTH_CLIENT_ID / _SECRET).",
  "calendar-docs":
    "Google Calendar & Docs is not configured (set GOOGLE_CALENDAR_DOCS_OAUTH_CLIENT_ID / _SECRET).",
  [GWS_OWN_APP]: "Google needs your own Google Cloud project first. Add its Client ID and secret on the Google card.",
};

const OWN_APP_CHANGED =
  "This connection was made with a Google Cloud project that has since been replaced. Reconnect.";

/**
 * The app a new connection signs in through: the agent computer's own when it
 * uses one (always in the Mac app), else the preset's.
 */
async function issuerForNewConnection(tenantId: string, scopeSet: GwsScopeSet): Promise<GwsIssuer> {
  return (await usesOwnGoogleApp(tenantId)) ? GWS_OWN_APP : gwsOauthAppForScope(scopeSet);
}

/**
 * The client an issuer's tokens come from. Our two apps read the deployment's
 * settings. The person's own app is the one saved on the agent computer, and
 * `issuedBy` (the client a connection was made with) must still be that one:
 * Google refreshes a token only for the client that issued it.
 */
async function issuerClient(
  tenantId: string,
  issuer: GwsIssuer,
  issuedBy?: string | null,
): Promise<OauthClient | null> {
  if (issuer !== GWS_OWN_APP) return oauthClient(issuer);
  return ownGoogleApp(tenantId, issuedBy);
}
function redirectUri(): string {
  return oauthCallbackUrl("/api/gws/oauth/callback");
}

/**
 * The return address a cloud agent computer's own Google app must list (its
 * client is a Web application). A Mac's Desktop client needs none registered.
 */
export function gwsOauthRedirectUri(): string {
  return redirectUri();
}
function stateSecret(): string {
  return requireSigningKey();
}

// --- signed state ----------------------------------------------------------
//
// Two payload shapes (all segments are UUIDs or base64url, so `.` is safe):
//   member (parity): `tenantId.ownerUserId.nonce`
//   agent:           `agent.tenantId.agentId.connectedBy.nonce`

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
export function peekGwsOAuthState(state: string): OAuthStart | null {
  const parsed = verifyState(state);
  if (!parsed) return null;
  return parsed.kind === "agent"
    ? { ...googleSignInTime(parsed.nonce), provider: PROVIDER, tenantId: parsed.tenantId, agentId: parsed.agentId, starterUserId: parsed.connectedBy }
    : { ...googleSignInTime(parsed.nonce), provider: PROVIDER, tenantId: parsed.tenantId, agentId: null, starterUserId: parsed.ownerUserId };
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
  if (!ownerUserId) throw new Error("gws: connecting a person's own account needs that person");
  return ownerUserId;
}

/**
 * Which credential row an operation targets (docs/plans/per-agent-auth.md):
 * `agentId` is the per-agent connection and WINS when its row exists;
 * `ownerUserId` keys the member-shaped fallback row: that person's own, and
 * null means none.
 */
export type GwsCredentialScope = {
  agentId?: string | null;
  ownerUserId?: string | null;
};

export type GwsCredentialSource = "agent" | "member";

/**
 * Dual-read row resolution: the agent's own row first, then the member row.
 * Returns null when neither exists. `select` must include whatever fields the
 * caller reads — the cast is on the caller's Pick type.
 */
async function findCredsRow<Fields>(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  scope: GwsCredentialScope,
  select: string,
): Promise<{ row: Fields; source: GwsCredentialSource } | null> {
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

type StoredGwsState = {
  refresh_token?: string;
  access_token?: string;
  expires_in?: number;
  tokens_issued_at?: number;
  oauth_state?: string;
  /** The Google app that issued (or, while pending, will issue) the tokens. Absent ⇒ `workspace`. */
  oauth_app?: GwsIssuer;
  /** The client that issued them. Kept for the person's own app, which they can replace. */
  client_id?: string;
  /** What Google granted, space-separated. */
  scope?: string;
  /** APIs the own app's project had turned off at the last check (service ids). */
  apis_off?: string[];
};

function decryptState(envelope: EncryptedEnvelope | null): StoredGwsState {
  if (!envelope) return {};
  try {
    return decryptJson<StoredGwsState>(envelope);
  } catch {
    return {};
  }
}

// --- start -----------------------------------------------------------------

export async function startGwsConnect(input: {
  tenantId: string;
  googleAppId?: string;
  ownerUserId: string | null;
  /** Per-agent connect: bind the credential to this agent (the doctrine model). */
  agentId?: string | null;
  /** Who is performing the OAuth dance — audit stamp on the per-agent row. */
  connectedBy?: string | null;
  /** Consent preset (`GWS_SCOPE_SETS`); omitted ⇒ the full workspace scope. */
  scopeSet?: GwsScopeSet | null;
}): Promise<{ authUrl: string }> {
  const resolvedScopeSet = input.scopeSet ?? "workspace";
  const app = input.googleAppId ? GWS_OWN_APP : await issuerForNewConnection(input.tenantId, resolvedScopeSet);
  const client = await issuerClient(input.tenantId, app, input.googleAppId);
  if (!client) throw new Error(NOT_CONFIGURED[app]);
  const nonce = googleSignInNonce();
  const starter = input.agentId ? input.connectedBy ?? input.ownerUserId : requireOwner(input.ownerUserId);
  if (!starter) throw new Error("gws: a per-agent connect requires the connecting user");
  const state = input.agentId
    ? signAgentState(input.tenantId, input.agentId, starter, nonce)
    : signMemberState(input.tenantId, starter, nonce);
  await startGoogleSignIn({
    tenantId: input.tenantId, provider: PROVIDER, agentId: input.agentId, ownerUserId: starter,
    pending: { oauth_state: nonce, oauth_app: app, ...(app === GWS_OWN_APP ? { client_id: client.id } : {}) },
  });

  const authParams: Record<string, string> = {
    response_type: "code",
    client_id: client.id,
    redirect_uri: redirectUri(),
    scope: GWS_SCOPE_SETS[resolvedScopeSet].join(" "),
    state,
    // offline + consent are required to receive a refresh token every time.
    access_type: "offline",
    prompt: "consent",
  };
  // Incremental authorization is opt-in only for the full `workspace` preset.
  // A narrowed preset (e.g. `sheets`) must NOT fold in scopes the user already
  // granted this GCP project through OTHER clients (e.g. GBP's `business.manage`)
  // — that would silently widen the token past the least-privilege consent the
  // narrow preset exists to give.
  if (resolvedScopeSet === "workspace") {
    authParams.include_granted_scopes = "true";
  }
  const authUrl = new URL(GOOGLE_AUTHORIZE_URL);
  authUrl.search = new URLSearchParams(authParams).toString();

  return { authUrl: authUrl.toString() };
}

// --- callback --------------------------------------------------------------

export type GwsComplete =
  | { ok: true; tenantId: string }
  | { ok: false; error: string };

export async function completeGwsOAuth(input: {
  code: string;
  state: string;
}): Promise<GwsComplete> {
  const parsed = verifyState(input.state);
  if (!parsed) return { ok: false, error: "invalid or tampered state" };
  const admin = supabaseAdmin();
  const pendingQuery = admin
    .from("tenant_llm_oauth_creds")
    .select("id, oauth_data_enc, status, google_oauth_pending")
    .eq("tenant_id", parsed.tenantId)
    .eq("provider", PROVIDER);
  const { data: row } = await (parsed.kind === "agent"
    ? pendingQuery.eq("agent_id", parsed.agentId)
    : pendingQuery.eq("owner_user_id", parsed.ownerUserId)
  ).maybeSingle<GoogleSignInRow>();
  if (!row) return { ok: false, error: "connection was not started" };

  const pending = row.google_oauth_pending ?? (row.status === "pending" ? decryptState(row.oauth_data_enc) : {});
  if (!pending.oauth_state || pending.oauth_state !== parsed.nonce) {
    return { ok: false, error: "state does not match a pending connection" };
  }

  // The code was issued to the app the connection started with; only its
  // client can redeem it, and only that client can refresh what comes back.
  const app = storedGwsIssuer(pending.oauth_app);
  const client = await issuerClient(parsed.tenantId, app, pending.client_id);
  if (!client) return { ok: false, error: NOT_CONFIGURED[app] };
  const exchanged = await exchangeCode(input.code, client);
  if (!exchanged.ok) {
    await failGoogleSignIn(row, parsed.nonce, `Sign-in failed: ${exchanged.error.slice(0, 300)}`);
    return { ok: false, error: exchanged.error };
  }

  const email = await fetchGoogleEmail(exchanged.accessToken);
  // A project the person made by hand may be missing an API: find out now,
  // so the card can say which, rather than a task failing on it later.
  const ownApp =
    app === GWS_OWN_APP
      ? {
          client_id: client.id,
          apis_off: await googleApisTurnedOff(exchanged.accessToken, exchanged.scope ?? ""),
        }
      : {};

  const error = await finishGoogleSignIn(row, parsed.nonce, {
    connected_by_user_id: parsed.kind === "agent" ? parsed.connectedBy : parsed.ownerUserId,
    oauth_data_enc: encryptJson({
      refresh_token: exchanged.refreshToken,
      access_token: exchanged.accessToken,
      expires_in: exchanged.expiresIn,
      tokens_issued_at: Date.now(),
      oauth_app: app,
      ...(exchanged.scope ? { scope: exchanged.scope } : {}),
      ...ownApp,
    } satisfies StoredGwsState),
    account_email: email ?? null,
    status: "active",
    error: null,
  });
  if (error) return { ok: false, error };

  return { ok: true, tenantId: parsed.tenantId };
}

type ExchangeResult =
  | { ok: true; accessToken: string; refreshToken: string; expiresIn?: number; scope?: string }
  | { ok: false; error: string };

async function exchangeCode(code: string, client: OauthClient): Promise<ExchangeResult> {
  let res: Response;
  try {
    res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri(),
        client_id: client.id,
        client_secret: client.secret,
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  const text = await res.text();
  if (!res.ok) return { ok: false, error: `${res.status} ${text.slice(0, 300)}` };
  let json: { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string };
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
    scope: typeof json.scope === "string" ? json.scope : undefined,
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

export type GwsStatus = {
  status: "disconnected" | "pending" | "active" | "error";
  connectedGoogleAppId?: string;
  accountEmail: string | null;
  error: string | null;
  /** Which row answered: the agent's own connection or a member fallback row. */
  source: GwsCredentialSource | null;
};

export async function getGwsStatus(
  tenantId: string,
  scope: GwsCredentialScope,
): Promise<GwsStatus> {
  const found = await findCredsRow<Pick<CredsRow, "status" | "account_email" | "error" | "oauth_data_enc">>(
    supabaseAdmin(),
    tenantId,
    scope,
    "status, account_email, error, oauth_data_enc",
  );
  if (!found) return { status: "disconnected", accountEmail: null, error: null, source: null };
  return {
    connectedGoogleAppId: decryptState(found.row.oauth_data_enc).client_id,
    status: (found.row.status ?? "disconnected") as GwsStatus["status"],
    accountEmail: found.row.account_email,
    error: found.row.error,
    source: found.source,
  };
}

export async function disconnectGws(
  tenantId: string,
  scope: GwsCredentialScope,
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
    if (error) throw new Error(`gws disconnect failed: ${error.message}`);
    if ((data ?? []).length > 0) return;
    // No per-agent row — fall through to the member delete for parity with
    // the other providers' card behavior.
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
  if (error) throw new Error(`gws disconnect failed: ${error.message}`);
}

// --- mint ------------------------------------------------------------------

export type MintedGwsToken =
  | { ok: true; accessToken: string; expiresAt: number | null }
  | { ok: false; status: number; error: string };

export async function mintGwsAccessToken(
  tenantId: string,
  scope: GwsCredentialScope,
): Promise<MintedGwsToken> {
  const admin = supabaseAdmin();
  const found = await findCredsRow<Pick<CredsRow, "id" | "oauth_data_enc" | "status">>(
    admin,
    tenantId,
    scope,
    "id, oauth_data_enc, status",
  );
  if (!found) return { ok: false, status: 404, error: "no gws connection" };
  const row = found.row;
  if (row.status !== "active") {
    return { ok: false, status: 409, error: "the Google Workspace connection needs to be reconnected" };
  }

  const tokens = decryptState(row.oauth_data_enc);
  if (!tokens.refresh_token) {
    return { ok: false, status: 409, error: "the Google Workspace connection needs to be reconnected" };
  }

  const issuedAt = tokens.tokens_issued_at ?? 0;
  let expiresAt = tokens.expires_in && issuedAt ? issuedAt + tokens.expires_in * 1000 : null;
  let accessToken = tokens.access_token ?? null;

  if (!accessToken || expiresAt === null || expiresAt < Date.now() + REFRESH_SKEW_MS) {
    const app = storedGwsIssuer(tokens.oauth_app);
    const client = await issuerClient(tenantId, app, tokens.client_id);
    if (!client && app === GWS_OWN_APP) {
      // The person replaced or removed the app this connection was made with.
      // Nothing can refresh it now, so the card should ask for a reconnect.
      await admin
        .from("tenant_llm_oauth_creds")
        .update({ status: "error", error: OWN_APP_CHANGED, updated_at: new Date().toISOString() })
        .eq("id", row.id)
        .eq("oauth_data_enc->>iv", row.oauth_data_enc!.iv);
      return { ok: false, status: 409, error: "the Google Workspace connection needs to be reconnected" };
    }
    // A deployment missing the app's client can't refresh, but the stored
    // grant is still good: say so without marking the connection broken.
    if (!client) return { ok: false, status: 503, error: NOT_CONFIGURED[app] };
    const refreshed = await refreshTokens(tokens.refresh_token, client);
    if (!refreshed.ok) {
      await admin
        .from("tenant_llm_oauth_creds")
        .update({
          status: "error",
          error: `Token refresh failed: ${refreshed.error.slice(0, 400)}`,
          updated_at: new Date().toISOString(),
        })
        .eq("id", row.id)
        .eq("oauth_data_enc->>iv", row.oauth_data_enc!.iv);
      return { ok: false, status: 409, error: "the Google Workspace connection needs to be reconnected" };
    }
    await admin
      .from("tenant_llm_oauth_creds")
      .update({
        oauth_data_enc: encryptJson({
          // Who issued the grant, and what the own app's project lacked, carry over.
          ...connectionFacts(tokens),
          // Google keeps the refresh token across refreshes; reuse the stored one.
          refresh_token: refreshed.refreshToken ?? tokens.refresh_token,
          access_token: refreshed.accessToken,
          expires_in: refreshed.expiresIn,
          tokens_issued_at: Date.now(),
        } satisfies StoredGwsState),
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id)
      .eq("oauth_data_enc->>iv", row.oauth_data_enc!.iv);
    accessToken = refreshed.accessToken;
    expiresAt = refreshed.expiresIn ? Date.now() + refreshed.expiresIn * 1000 : null;
  }

  if (!accessToken) {
    return { ok: false, status: 409, error: "the Google Workspace connection needs to be reconnected" };
  }
  return { ok: true, accessToken, expiresAt };
}

/** What a stored connection says about itself besides its tokens. */
function connectionFacts(tokens: StoredGwsState): StoredGwsState {
  return {
    ...(tokens.oauth_app ? { oauth_app: tokens.oauth_app } : {}),
    ...(tokens.client_id ? { client_id: tokens.client_id } : {}),
    ...(tokens.scope ? { scope: tokens.scope } : {}),
    ...(tokens.apis_off?.length ? { apis_off: tokens.apis_off } : {}),
  };
}

// --- the agent computer's own Google app (the Mac app; a choice in the cloud) ---

/**
 * The APIs a connection made with the person's own app still has turned off
 * in its project, as service ids. Found when the sign-in finishes. While any
 * are off, each read checks again, so the card clears by itself once the
 * person has turned them on (it reads again when its window regains focus).
 */
export async function gwsApisTurnedOff(tenantId: string, scope: GwsCredentialScope): Promise<string[]> {
  const admin = supabaseAdmin();
  const select = "id, oauth_data_enc, status";
  type Row = Pick<CredsRow, "id" | "oauth_data_enc" | "status">;
  const found = await findCredsRow<Row>(admin, tenantId, scope, select);
  if (!found || found.row.status !== "active") return [];
  const stored = decryptState(found.row.oauth_data_enc);
  if (storedGwsIssuer(stored.oauth_app) !== GWS_OWN_APP || !stored.apis_off?.length) return [];

  const minted = await mintGwsAccessToken(tenantId, scope);
  if (!minted.ok) return stored.apis_off;
  const stillOff = await googleApisTurnedOff(minted.accessToken, stored.scope ?? "");
  if (stillOff.length === stored.apis_off.length) return stillOff;
  // The mint above may have saved fresh tokens: read the row again before writing.
  const again = await findCredsRow<Row>(admin, tenantId, scope, select);
  if (again?.row.id === found.row.id && again.row.status === "active") {
    const fresh = decryptState(again.row.oauth_data_enc);
    if (fresh.client_id !== stored.client_id) return stillOff;
    if (stillOff.length) fresh.apis_off = stillOff;
    else delete fresh.apis_off;
    await admin
      .from("tenant_llm_oauth_creds")
      .update({
        oauth_data_enc: encryptJson(fresh),
        updated_at: new Date().toISOString(),
      })
      .eq("id", found.row.id)
      .eq("oauth_data_enc->>iv", again.row.oauth_data_enc!.iv);
  }
  return stillOff;
}

type RefreshResult =
  | { ok: true; accessToken: string; refreshToken?: string; expiresIn?: number }
  | { ok: false; error: string };

async function refreshTokens(refreshToken: string, client: OauthClient): Promise<RefreshResult> {
  let res: Response;
  try {
    res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: client.id,
        client_secret: client.secret,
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
