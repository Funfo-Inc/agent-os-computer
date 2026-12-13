import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

import { serverEnv } from "@/env";
import { isCurrentMember } from "@/lib/agents/ownership";
import { oauthCallbackUrl } from "@/lib/oauth/callback-url";
import { supabaseAdmin } from "@/lib/supabase/server";

import { GOOGLE_ADS_API, saysApiIsOff } from "@/lib/connections/google-own-app";

import {
  failGoogleSignIn, finishGoogleSignIn, googleSignInNonce, googleSignInTime, startGoogleSignIn,
  type GoogleSignInRow,
} from "./google-sign-in";
import { decryptJson, encryptJson, requireSigningKey, type EncryptedEnvelope } from "./crypto";
import {
  googleAdsClientById,
  resolveGoogleAdsClient,
  type GoogleAdsOauthClient,
} from "./google-ads-client";
import { ownGoogleApp } from "./google-own-app";
import { gwsOauthRedirectUri } from "./gws-oauth";
import type { OAuthStart } from "@/lib/oauth/callback-rules";

/**
 * Google Ads OAuth — control-plane half.
 *
 * Mirrors gws-oauth.ts (which mirrors gbp-oauth.ts / freee-oauth.ts): a
 * standard authorization-code + refresh flow with a platform-level Google
 * OAuth client, asking only for the Google Ads API scope. The refresh token is
 * stored encrypted on the control plane; the runtime never sees it. Google Ads
 * calls are PROXIED through the control plane too (`/api/runtime/google-ads/api`,
 * src/lib/serverless/google-ads-api.ts): Google meters API quota per Cloud
 * project — Agent OS's, shared by every tenant — so the calls funnel through one
 * place where that budget can be governed, and the (optional) developer token
 * never reaches a tenant's agent computer. `/api/runtime/google-ads/token`
 * exists for the lane's live connection probe (`LANE_TOKEN_PATHS`), not for
 * the tools.
 *
 * Credential scoping (docs/plans/per-agent-auth.md): connections belong to the
 * AGENT — rows keyed (tenant_id, provider='google-ads', agent_id), with
 * `connected_by_user_id` recording who performed the OAuth dance (audit only).
 * The member-keyed shape (agent_id NULL, owner_user_id set) exists only for
 * parity with the shared dual-read helpers; this lane never had a per-member
 * era, so in practice every row is an agent row.
 *
 * The OAuth client of a NEW connection is the agent computer's own Google app
 * and nothing else (src/lib/serverless/google-own-app.ts; 2026-11-25, "like X":
 * the customer brings their own app). THE OWNING PROJECT'S Google Ads API
 * access level (Test / Explorer / Basic / Standard) and quota govern the
 * calls: Google sunset developer tokens on 2026-09-09 and moved the level onto
 * the Cloud project that owns the OAuth client, and its developer policy asks
 * each advertiser or agency to use its own project. So there is no fallback to
 * an app of ours: with no app saved, the card shows the guide to one. The same
 * app serves the agent computer's Google Workspace agents, and a Google Ads
 * sign-in returns to the Workspace lane's address (`/api/gws/oauth/callback`,
 * which hands an `ads`-tagged state back here), so the app lists one return
 * address for both.
 *
 * Refresh tokens are bound to the client that issued them, so each
 * connection's envelope records `client_id` and a refresh looks THAT client
 * up: the own app, or for connections made before 2026-11-25 the old
 * per-agent-computer row or the platform client (google-ads-client.ts).
 * Replacing or removing the own app flags the connections it issued
 * (`google-own-app-lanes.ts`). GOOGLE_ADS_DEVELOPER_TOKEN is optional
 * — sent when present, ignored by Google.
 *
 * The signed `state` carries the target so the callback runs with no session
 * — it works in a first-party top-level popup.
 */

const PROVIDER = "google-ads";

const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
// `openid email` rides along so the callback can resolve WHICH Google account
// was linked (`fetchGoogleEmail` → `account_email`, surfaced in the connect
// card). `adwords` is the one Google Ads API scope — there is no read-only
// variant; what the agent may DO is bounded by the tools the platform exposes
// (read-only reporting today, see apps/mastra-runtime/src/tools/google-ads.ts).
const GOOGLE_ADS_SCOPE = ["openid", "email", "https://www.googleapis.com/auth/adwords"].join(
  " ",
);

const REFRESH_SKEW_MS = 120_000;

/**
 * The platform's Google Ads developer token, if one is still on file — sent
 * as the `developer-token` header when present (src/lib/serverless/
 * google-ads-api.ts). Optional since Google's 2026-09-09 sunset: the API
 * access level now follows the Cloud project that owns the OAuth client.
 */
export function googleAdsDeveloperToken(): string | undefined {
  return serverEnv().googleAdsDeveloperToken ?? undefined;
}
/**
 * The client a NEW Google Ads connection signs in through: the agent
 * computer's own Google app, or null while it has none (the card then shows
 * the guide to one). Never an app of ours.
 */
export async function googleAdsClientForNewConnection(
  tenantId: string,
  clientId?: string,
): Promise<GoogleAdsOauthClient | null> {
  const own = await ownGoogleApp(tenantId, clientId);
  return own ? { clientId: own.id, clientSecret: own.secret } : null;
}

/**
 * The client that issued a connection, by id: the own app when it still is
 * that one, else the old row or the platform client that made connections
 * before 2026-11-25. Null ⇒ nothing configured holds that id any more.
 */
async function googleAdsIssuingClient(
  tenantId: string,
  clientId: string,
): Promise<GoogleAdsOauthClient | null> {
  const own = await ownGoogleApp(tenantId, clientId);
  if (own?.id === clientId) return { clientId: own.id, clientSecret: own.secret };
  return googleAdsClientById(tenantId, clientId);
}

/** Whether NEW connections can start for this tenant: it has its own Google app. */
export async function googleAdsOauthConfigured(tenantId: string): Promise<boolean> {
  return (await googleAdsClientForNewConnection(tenantId)) !== null;
}

/**
 * Where Google returns a sign-in. New ones (`ads`-tagged state) come back to
 * the Workspace lane's address, the one the agent computer's Google app lists;
 * flows started before 2026-11-25 (`agent` / member state) to the lane's own,
 * the address the old clients list. The code exchange must send the same one.
 */
function redirectUriFor(via: "shared" | "own"): string {
  return via === "shared" ? gwsOauthRedirectUri() : oauthCallbackUrl("/api/google-ads/oauth/callback");
}
function stateSecret(): string {
  return requireSigningKey();
}

// --- signed state ----------------------------------------------------------
//
// Payload shapes (all segments are UUIDs or base64url, so `.` is safe):
//   member (parity):       `tenantId.ownerUserId.nonce`
//   agent (before 11-25):  `agent.tenantId.agentId.connectedBy.nonce`
//   agent (own app):       `ads.tenantId.agentId.connectedBy.nonce`
//
// The `ads` tag marks a sign-in that returns to the Workspace lane's address.
// The two lanes sign their states with the same secret, and the `agent` shape
// is the Workspace lane's too, so only the tag tells that route a state is
// ours (`isSharedCallbackGoogleAdsState`).

const AGENT_STATE_TAG = "agent";
const SHARED_CALLBACK_STATE_TAG = "ads";

type ParsedState =
  | { kind: "member"; tenantId: string; ownerUserId: string; nonce: string }
  | {
      kind: "agent";
      tenantId: string;
      agentId: string;
      connectedBy: string;
      nonce: string;
      /** Which address Google returned the sign-in to (`redirectUriFor`). */
      via: "shared" | "own";
    };

function signPayload(payload: string): string {
  const sig = createHmac("sha256", stateSecret()).update(payload).digest("base64url");
  return `${Buffer.from(payload).toString("base64url")}.${sig}`;
}

/** A per-agent sign-in through the agent computer's own app, returning to the shared address. */
function signAgentState(
  tenantId: string,
  agentId: string,
  connectedBy: string,
  nonce: string,
): string {
  return signPayload(`${SHARED_CALLBACK_STATE_TAG}.${tenantId}.${agentId}.${connectedBy}.${nonce}`);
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
  const tag = parts[0];
  if (
    parts.length === 5 &&
    (tag === AGENT_STATE_TAG || tag === SHARED_CALLBACK_STATE_TAG) &&
    parts.every(Boolean)
  ) {
    return {
      kind: "agent",
      tenantId: parts[1]!,
      agentId: parts[2]!,
      connectedBy: parts[3]!,
      nonce: parts[4]!,
      via: tag === SHARED_CALLBACK_STATE_TAG ? "shared" : "own",
    };
  }
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
  return { kind: "member", tenantId: parts[0], ownerUserId: parts[1], nonce: parts[2] };
}

/**
 * Whether a state that reached the Workspace lane's return address is a
 * Google Ads sign-in: one this lane signed, with the `ads` tag. That route
 * hands it to `handleGoogleAdsOAuthCallback`.
 */
export function isSharedCallbackGoogleAdsState(state: string): boolean {
  const parsed = verifyState(state);
  return parsed?.kind === "agent" && parsed.via === "shared";
}

/**
 * What a callback's `state` says about its connection, for the checks every
 * callback makes before it saves a token (`oauth/callback-gate.ts`). Null when
 * the state is not one this app signed.
 */
export function peekGoogleAdsOAuthState(state: string): OAuthStart | null {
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
 * Which credential row an operation targets (docs/plans/per-agent-auth.md):
 * `agentId` is the per-agent connection and WINS when its row exists;
 * `ownerUserId` keys the member-shaped fallback row: that person's own, and
 * null means none.
 */
export type GoogleAdsCredentialScope = {
  agentId?: string | null;
  ownerUserId?: string | null;
};

export type GoogleAdsCredentialSource = "agent" | "member";

/**
 * Dual-read row resolution: the agent's own row first, then the member row.
 * Returns null when neither exists. `select` must include whatever fields the
 * caller reads — the cast is on the caller's Pick type.
 */
async function findCredsRow<Fields>(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  scope: GoogleAdsCredentialScope,
  select: string,
): Promise<{ row: Fields; source: GoogleAdsCredentialSource } | null> {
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

type StoredGoogleAdsState = {
  refresh_token?: string;
  access_token?: string;
  expires_in?: number;
  tokens_issued_at?: number;
  oauth_state?: string;
  /**
   * The OAuth client that issued the tokens — refreshes must use its secret.
   * On a pending row, the client the sign-in started with: only it can redeem
   * the code.
   */
  client_id?: string;
  /** The Google Ads API, when the app's project still has it turned off (`GOOGLE_ADS_API.service`). */
  apis_off?: string[];
};

function decryptState(envelope: EncryptedEnvelope | null): StoredGoogleAdsState {
  if (!envelope) return {};
  try {
    return decryptJson<StoredGoogleAdsState>(envelope);
  } catch {
    return {};
  }
}

// --- start -----------------------------------------------------------------

export async function startGoogleAdsConnect(input: {
  tenantId: string;
  googleAppId?: string;
  ownerUserId: string | null;
  /** Per-agent connect: bind the credential to this agent (the doctrine model). */
  agentId?: string | null;
  /** Who is performing the OAuth dance — audit stamp on the per-agent row. */
  connectedBy?: string | null;
}): Promise<{ authUrl: string }> {
  // Connections belong to agents. This lane never had a person's own
  // connection, so none is started: naming nobody gets nobody's account
  // (docs/security/connection-fallback.md), and naming someone gets none either.
  if (!input.agentId) {
    throw new Error(
      input.ownerUserId
        ? "google-ads: a connection belongs to an agent"
        : "google-ads: connecting a person's own account needs that person",
    );
  }
  const client = await googleAdsClientForNewConnection(input.tenantId, input.googleAppId);
  if (!client) throw new Error(GOOGLE_ADS_NEEDS_OWN_APP);
  const connectedBy = input.connectedBy ?? input.ownerUserId;
  if (!connectedBy) {
    throw new Error("google-ads: a per-agent connect requires the connecting user");
  }
  const nonce = googleSignInNonce();
  const state = signAgentState(input.tenantId, input.agentId, connectedBy, nonce);
  await startGoogleSignIn({
    tenantId: input.tenantId, provider: PROVIDER, agentId: input.agentId, ownerUserId: connectedBy,
    pending: { oauth_state: nonce, client_id: client.clientId },
  });

  // No `include_granted_scopes`: folding in scopes the user already granted
  // this GCP project through the Workspace or GBP client would silently widen
  // an ads-only consent past what the connect card promised.
  const authParams: Record<string, string> = {
    response_type: "code",
    client_id: client.clientId,
    redirect_uri: redirectUriFor("shared"),
    scope: GOOGLE_ADS_SCOPE,
    state,
    // offline + consent are required to receive a refresh token every time.
    access_type: "offline",
    prompt: "consent",
  };
  const authUrl = new URL(GOOGLE_AUTHORIZE_URL);
  authUrl.search = new URLSearchParams(authParams).toString();

  return { authUrl: authUrl.toString() };
}

// --- callback --------------------------------------------------------------

export type GoogleAdsComplete =
  | { ok: true; tenantId: string }
  | { ok: false; error: string };

export async function completeGoogleAdsOAuth(input: {
  code: string;
  state: string;
}): Promise<GoogleAdsComplete> {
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

  // The code was issued to the client the sign-in started with (recorded on
  // the pending row since 2026-11-25; older flows re-resolve the old client).
  const client = row.google_oauth_pending && pending.client_id
    ? await googleAdsClientForNewConnection(parsed.tenantId, pending.client_id)
    : pending.client_id
      ? await googleAdsIssuingClient(parsed.tenantId, pending.client_id)
      : await resolveGoogleAdsClient(parsed.tenantId);
  if (!client) {
    await failGoogleSignIn(row, parsed.nonce, "The Google Cloud project this sign-in started with is no longer this agent computer's. Connect again.");
    return { ok: false, error: "the Google Cloud project this sign-in started with is no longer this agent computer's" };
  }
  const via = parsed.kind === "agent" ? parsed.via : "own";
  const exchanged = await exchangeCode(input.code, client, redirectUriFor(via));
  if (!exchanged.ok) {
    await failGoogleSignIn(row, parsed.nonce, `Sign-in failed: ${exchanged.error.slice(0, 300)}`);
    return { ok: false, error: exchanged.error };
  }

  const email = await fetchGoogleEmail(exchanged.accessToken);
  // A project made by hand may not have the Google Ads API on yet: find out
  // now, so the card can say so, rather than the agent's first query failing.
  const adsApiOff = (await googleAdsApiIsOff(exchanged.accessToken)) ? [GOOGLE_ADS_API.service] : [];

  const error = await finishGoogleSignIn(row, parsed.nonce, {
    connected_by_user_id: parsed.kind === "agent" ? parsed.connectedBy : parsed.ownerUserId,
    oauth_data_enc: encryptJson({
      refresh_token: exchanged.refreshToken,
      access_token: exchanged.accessToken,
      expires_in: exchanged.expiresIn,
      tokens_issued_at: Date.now(),
      client_id: client.clientId,
      ...(adsApiOff.length ? { apis_off: adsApiOff } : {}),
    } satisfies StoredGoogleAdsState),
    account_email: email ?? null,
    status: "active",
    error: null,
  });
  if (error) return { ok: false, error };

  return { ok: true, tenantId: parsed.tenantId };
}

type ExchangeResult =
  | { ok: true; accessToken: string; refreshToken: string; expiresIn?: number }
  | { ok: false; error: string };

async function exchangeCode(
  code: string,
  client: GoogleAdsOauthClient,
  redirectUri: string,
): Promise<ExchangeResult> {
  let res: Response;
  try {
    res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: client.clientId,
        client_secret: client.clientSecret,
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

export type GoogleAdsStatus = {
  status: "disconnected" | "pending" | "active" | "error";
  connectedGoogleAppId?: string;
  accountEmail: string | null;
  error: string | null;
  /** Which row answered: the agent's own connection or a member fallback row. */
  source: GoogleAdsCredentialSource | null;
};

export async function getGoogleAdsStatus(
  tenantId: string,
  scope: GoogleAdsCredentialScope,
): Promise<GoogleAdsStatus> {
  const found = await findCredsRow<Pick<CredsRow, "status" | "account_email" | "error" | "oauth_data_enc">>(
    supabaseAdmin(),
    tenantId,
    scope,
    "status, account_email, error, oauth_data_enc",
  );
  if (!found) return { status: "disconnected", accountEmail: null, error: null, source: null };
  return {
    connectedGoogleAppId: decryptState(found.row.oauth_data_enc).client_id,
    status: (found.row.status ?? "disconnected") as GoogleAdsStatus["status"],
    accountEmail: found.row.account_email,
    error: found.row.error,
    source: found.source,
  };
}

export async function disconnectGoogleAds(
  tenantId: string,
  scope: GoogleAdsCredentialScope,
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
    if (error) throw new Error(`google-ads disconnect failed: ${error.message}`);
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
  if (error) throw new Error(`google-ads disconnect failed: ${error.message}`);
}

// --- mint ------------------------------------------------------------------

export type MintedGoogleAdsToken =
  | {
      ok: true;
      accessToken: string;
      expiresAt: number | null;
      /** The client that issued it: its project holds the Google Ads access level. */
      clientId: string;
    }
  | { ok: false; status: number; error: string };

export async function mintGoogleAdsAccessToken(
  tenantId: string,
  scope: GoogleAdsCredentialScope,
): Promise<MintedGoogleAdsToken> {
  const admin = supabaseAdmin();
  const found = await findCredsRow<Pick<CredsRow, "id" | "oauth_data_enc" | "status">>(
    admin,
    tenantId,
    scope,
    "id, oauth_data_enc, status",
  );
  if (!found) return { ok: false, status: 404, error: "no google-ads connection" };
  const row = found.row;
  if (row.status !== "active") {
    return { ok: false, status: 409, error: "the Google Ads connection needs to be reconnected" };
  }

  const tokens = decryptState(row.oauth_data_enc);
  if (!tokens.refresh_token) {
    return { ok: false, status: 409, error: "the Google Ads connection needs to be reconnected" };
  }

  // Refresh tokens only work with the client that issued them. Rows stamped
  // with a client_id look that client up (the own app, or the old row or
  // platform client of connections made before 2026-11-25); rows older than
  // the stamp take the old clients.
  const client = tokens.client_id
    ? await googleAdsIssuingClient(tenantId, tokens.client_id)
    : await resolveGoogleAdsClient(tenantId);
  if (!client) {
    await admin
      .from("tenant_llm_oauth_creds")
      .update({
        status: "error",
        error: OWN_APP_GONE,
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id)
      .eq("oauth_data_enc->>iv", row.oauth_data_enc!.iv);
    return { ok: false, status: 409, error: "the Google Ads connection needs to be reconnected" };
  }

  const issuedAt = tokens.tokens_issued_at ?? 0;
  let expiresAt = tokens.expires_in && issuedAt ? issuedAt + tokens.expires_in * 1000 : null;
  let accessToken = tokens.access_token ?? null;

  if (!accessToken || expiresAt === null || expiresAt < Date.now() + REFRESH_SKEW_MS) {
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
      return { ok: false, status: 409, error: "the Google Ads connection needs to be reconnected" };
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
          apis_off: tokens.apis_off,
          client_id: tokens.client_id ?? client.clientId,
        }),
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id)
      .eq("oauth_data_enc->>iv", row.oauth_data_enc!.iv);
    accessToken = refreshed.accessToken;
    expiresAt = refreshed.expiresIn ? Date.now() + refreshed.expiresIn * 1000 : null;
  }

  if (!accessToken) {
    return { ok: false, status: 409, error: "the Google Ads connection needs to be reconnected" };
  }
  return { ok: true, accessToken, expiresAt, clientId: client.clientId };
}

// --- the agent computer's own Google app ----------------------------------------

/** What a Google Ads connect without an app answers (the card shows the guide instead). */
export const GOOGLE_ADS_NEEDS_OWN_APP =
  "Google Ads signs in through this agent computer's own Google Cloud project. An agent computer owner or admin adds it on this agent's Google Ads card first.";

/** The reason on a connection whose Google app was replaced or removed. */
const OWN_APP_GONE =
  "This connection was made with a Google Cloud project this agent computer no longer uses. Reconnect.";

const PROBE_TIMEOUT_MS = 8_000;

/**
 * Whether the token's project has the Google Ads API turned off. Google
 * answers "disabled" then; anything else, an unreachable API included, counts
 * as on, so only Google's own word is reported.
 */
async function googleAdsApiIsOff(accessToken: string): Promise<boolean> {
  try {
    const res = await fetch(GOOGLE_ADS_API.probe, {
      headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (res.status !== 403) return false;
    return saysApiIsOff(res.status, await res.text());
  } catch {
    return false;
  }
}

/**
 * Whether the agent's connection still has the Google Ads API turned off in
 * its app's project, as found when the sign-in finished. While it is, each
 * read checks again, so the card's note clears by itself once the person has
 * turned it on. Also the client the connection signs in through, for the
 * card's link into that project.
 */
export async function googleAdsApiTurnedOff(
  tenantId: string,
  scope: GoogleAdsCredentialScope,
): Promise<{ off: boolean; clientId: string | null }> {
  const admin = supabaseAdmin();
  const select = "id, oauth_data_enc, status";
  type Row = Pick<CredsRow, "id" | "oauth_data_enc" | "status">;
  const found = await findCredsRow<Row>(admin, tenantId, scope, select);
  if (!found || found.row.status !== "active") return { off: false, clientId: null };
  const stored = decryptState(found.row.oauth_data_enc);
  const clientId = stored.client_id ?? null;
  if (!stored.apis_off?.length) return { off: false, clientId };

  const minted = await mintGoogleAdsAccessToken(tenantId, scope);
  if (!minted.ok) return { off: true, clientId };
  const off = await googleAdsApiIsOff(minted.accessToken);
  if (off) return { off, clientId };
  // The mint above may have saved fresh tokens: read the row again before writing.
  const again = await findCredsRow<Row>(admin, tenantId, scope, select);
  if (again?.row.id === found.row.id && again.row.status === "active") {
    const fresh = decryptState(again.row.oauth_data_enc);
    if (fresh.client_id !== stored.client_id) return { off, clientId };
    delete fresh.apis_off;
    await admin
      .from("tenant_llm_oauth_creds")
      .update({ oauth_data_enc: encryptJson(fresh), updated_at: new Date().toISOString() })
      .eq("id", found.row.id)
      .eq("oauth_data_enc->>iv", again.row.oauth_data_enc!.iv);
  }
  return { off: false, clientId };
}

type RefreshResult =
  | { ok: true; accessToken: string; refreshToken?: string; expiresIn?: number }
  | { ok: false; error: string };

async function refreshTokens(
  refreshToken: string,
  client: GoogleAdsOauthClient,
): Promise<RefreshResult> {
  let res: Response;
  try {
    res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: client.clientId,
        client_secret: client.clientSecret,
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
