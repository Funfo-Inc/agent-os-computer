import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

import { supabaseAdmin } from "@/lib/supabase/server";

import { googleAnalyticsApisForScopes, saysApiIsOff } from "@/lib/connections/google-own-app";
import type { OAuthStart } from "@/lib/oauth/callback-rules";

import {
  failGoogleSignIn, finishGoogleSignIn, googleSignInNonce, googleSignInTime, startGoogleSignIn,
  type GoogleSignInRow,
} from "./google-sign-in";
import { decryptJson, encryptJson, requireSigningKey, type EncryptedEnvelope } from "./crypto";
import { ownGoogleApp, type OwnGoogleApp } from "./google-own-app";
import { gwsOauthRedirectUri } from "./gws-oauth";

/**
 * Google Analytics & Search Console OAuth — control-plane half
 * (docs/integrations/google-analytics.md).
 *
 * One read-only sign-in for both products: `analytics.readonly` (the Admin
 * and Data APIs: accounts, properties, reports, real time) and
 * `webmasters.readonly` (Search Console: sites, search performance, URL
 * inspection, sitemaps). The refresh token stays encrypted here; the agent
 * computer asks `/api/runtime/google-analytics/token` for a short-lived access
 * token per call and calls Google itself. Quota is not ours to govern: the
 * Data API counts per Cloud project per property, and the project is the
 * customer's.
 *
 * Signs in ONLY through the agent computer's own Google app
 * (src/lib/serverless/google-own-app.ts, the Keychain's "Google app"), in the
 * cloud and the Mac app alike, like Google Ads (2026-12-04: no client in
 * our verified project, so its Google review is untouched). With no app saved
 * the card shows the guide, and the agent walks the person through it in chat
 * (the runtime's `google-app-setup` skill). The sign-in returns to the Google
 * Workspace lane's address, the one the app lists for every lane
 * (`/api/gws/oauth/callback`, which hands a `ga`-tagged state here).
 *
 * Connections belong to the AGENT (docs/plans/per-agent-auth.md): rows keyed
 * (tenant_id, provider='google-analytics', agent_id), `connected_by_user_id`
 * recording who signed in. There is no member-row shape: a request that names
 * no agent gets nothing (docs/security/connection-fallback.md).
 *
 * Google lets the person untick one of the two permissions on its consent
 * screen. The granted scopes come back with the token and are kept on the row,
 * so the tools can say "Search Console wasn't allowed: reconnect and keep both
 * ticked" instead of failing at Google.
 *
 * Refresh tokens are bound to the client that issued them: each row records
 * `client_id`, and replacing or removing the own app flags the connections it
 * issued (the issuer lookup in
 * google-own-app-lanes.ts).
 */

const PROVIDER = "google-analytics";

const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

export const GOOGLE_ANALYTICS_SCOPE_URL = "https://www.googleapis.com/auth/analytics.readonly";
export const SEARCH_CONSOLE_SCOPE_URL = "https://www.googleapis.com/auth/webmasters.readonly";

// `openid email` ride along so the callback can name the Google account the
// card shows. Read-only scopes only: the agent's tools never change a
// property, a site, a sitemap or an index request.
const SCOPE = ["openid", "email", GOOGLE_ANALYTICS_SCOPE_URL, SEARCH_CONSOLE_SCOPE_URL].join(" ");

const REFRESH_SKEW_MS = 120_000;
const PROBE_TIMEOUT_MS = 8_000;

/** What a connect without an app answers (the card shows the guide instead). */
export const GOOGLE_ANALYTICS_NEEDS_OWN_APP =
  "Google Analytics and Search Console sign in through this agent computer's own Google Cloud project. An agent computer owner or admin adds it on this agent's Google Analytics card first.";

/** The reason on a connection whose Google app was replaced or removed. */
const OWN_APP_GONE =
  "This connection was made with a Google Cloud project this agent computer no longer uses. Reconnect.";

const RECONNECT = "the Google Analytics connection needs to be reconnected";

function stateSecret(): string {
  return requireSigningKey();
}

// --- signed state ----------------------------------------------------------
//
// `ga.tenantId.agentId.connectedBy.nonce`, base64url + HMAC. The tag is what
// tells the Workspace lane's return address that the state is ours
// (`isSharedCallbackGoogleAnalyticsState`): the lanes may share a secret, and
// Google Ads' `ads` and Workspace's `agent` states have the same five parts.

const STATE_TAG = "ga";

type ParsedState = { tenantId: string; agentId: string; connectedBy: string; nonce: string };

function sign(payload: string): string {
  const sig = createHmac("sha256", stateSecret()).update(payload).digest("base64url");
  return `${Buffer.from(payload).toString("base64url")}.${sig}`;
}

function verifyState(state: string): ParsedState | null {
  const dot = state.lastIndexOf(".");
  if (dot <= 0) return null;
  let payload: string;
  try {
    payload = Buffer.from(state.slice(0, dot), "base64url").toString("utf8");
  } catch {
    return null;
  }
  const expected = createHmac("sha256", stateSecret()).update(payload).digest("base64url");
  const a = Buffer.from(state.slice(dot + 1));
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const parts = payload.split(".");
  if (parts.length !== 5 || parts[0] !== STATE_TAG || !parts.every(Boolean)) return null;
  return { tenantId: parts[1]!, agentId: parts[2]!, connectedBy: parts[3]!, nonce: parts[4]! };
}

/** Whether a state that reached the Workspace lane's return address is a Google Analytics sign-in. */
export function isSharedCallbackGoogleAnalyticsState(state: string): boolean {
  return verifyState(state) !== null;
}

/** What a callback's `state` says about its connection, for `oauth/callback-gate.ts`. */
export function peekGoogleAnalyticsOAuthState(state: string): OAuthStart | null {
  const parsed = verifyState(state);
  return parsed
    ? { ...googleSignInTime(parsed.nonce), provider: PROVIDER, tenantId: parsed.tenantId, agentId: parsed.agentId, starterUserId: parsed.connectedBy }
    : null;
}

// --- stored row ------------------------------------------------------------

type CredsRow = {
  id: string;
  oauth_data_enc: EncryptedEnvelope | null;
  account_email: string | null;
  status: "pending" | "active" | "error" | null;
  error: string | null;
};

type StoredState = {
  refresh_token?: string;
  access_token?: string;
  expires_in?: number;
  tokens_issued_at?: number;
  oauth_state?: string;
  /** The client that issued the tokens (on a pending row, the one the sign-in started with). */
  client_id?: string;
  /** The scopes Google granted, space-separated, as its token answer gave them. */
  granted?: string;
  /** API service ids the app's project still had turned off when last checked. */
  apis_off?: string[];
};

function decryptState(envelope: EncryptedEnvelope | null): StoredState {
  if (!envelope) return {};
  try {
    return decryptJson<StoredState>(envelope);
  } catch {
    return {};
  }
}

async function findAgentRow<Fields>(tenantId: string, agentId: string, select: string): Promise<Fields | null> {
  const { data } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .select(select)
    .eq("tenant_id", tenantId)
    .eq("provider", PROVIDER)
    .eq("agent_id", agentId)
    .maybeSingle<Fields>();
  return data ?? null;
}

/** Which parts of the sign-in Google granted (both, when the scope list is unknown). */
export function grantedParts(granted: string | undefined): { analytics: boolean; searchConsole: boolean } {
  if (!granted) return { analytics: true, searchConsole: true };
  const list = granted.split(/\s+/);
  return {
    analytics: list.includes(GOOGLE_ANALYTICS_SCOPE_URL),
    searchConsole: list.includes(SEARCH_CONSOLE_SCOPE_URL),
  };
}

// --- start -----------------------------------------------------------------

/** Whether NEW connections can start for this tenant: it has its own Google app. */
export async function googleAnalyticsOauthConfigured(tenantId: string): Promise<boolean> {
  return (await ownGoogleApp(tenantId)) !== null;
}

/** The scope the lane handlers pass around; only the agent is used. */
export type GoogleAnalyticsCredentialScope = { agentId?: string | null; ownerUserId?: string | null };

export async function startGoogleAnalyticsConnect(input: {
  tenantId: string;
  googleAppId?: string;
  ownerUserId: string | null;
  agentId?: string | null;
  connectedBy?: string | null;
}): Promise<{ authUrl: string }> {
  if (!input.agentId) throw new Error("google-analytics: a connection belongs to an agent");
  const app = await ownGoogleApp(input.tenantId, input.googleAppId);
  if (!app) throw new Error(GOOGLE_ANALYTICS_NEEDS_OWN_APP);
  const connectedBy = input.connectedBy ?? input.ownerUserId;
  if (!connectedBy) throw new Error("google-analytics: a connection needs the person connecting it");

  const nonce = googleSignInNonce();
  const state = sign(`${STATE_TAG}.${input.tenantId}.${input.agentId}.${connectedBy}.${nonce}`);
  await startGoogleSignIn({
    tenantId: input.tenantId, provider: PROVIDER, agentId: input.agentId, ownerUserId: connectedBy,
    pending: { oauth_state: nonce, client_id: app.id },
  });

  // No `include_granted_scopes`: Google counts grants per Cloud project, and
  // folding in what the person already granted the same app for Google
  // Workspace or Google Ads would widen a read-only consent past what the card
  // promised (the 2026-11-26 Business Profile lesson).
  const authUrl = new URL(GOOGLE_AUTHORIZE_URL);
  authUrl.search = new URLSearchParams({
    response_type: "code",
    client_id: app.id,
    redirect_uri: gwsOauthRedirectUri(),
    scope: SCOPE,
    state,
    access_type: "offline",
    prompt: "consent",
  }).toString();
  return { authUrl: authUrl.toString() };
}

// --- callback --------------------------------------------------------------

export type GoogleAnalyticsComplete =
  | { ok: true; tenantId: string; analytics: boolean; searchConsole: boolean }
  | { ok: false; error: string };

export async function completeGoogleAnalyticsOAuth(input: {
  code: string;
  state: string;
}): Promise<GoogleAnalyticsComplete> {
  const parsed = verifyState(input.state);
  if (!parsed) return { ok: false, error: "invalid or tampered state" };
  const row = await findAgentRow<GoogleSignInRow>(
    parsed.tenantId,
    parsed.agentId,
    "id, oauth_data_enc, status, google_oauth_pending",
  );
  if (!row) return { ok: false, error: "connection was not started" };
  const pending = row.google_oauth_pending ?? (row.status === "pending" ? decryptState(row.oauth_data_enc) : {});
  if (!pending.oauth_state || pending.oauth_state !== parsed.nonce) {
    return { ok: false, error: "state does not match a pending connection" };
  }

  // The code was issued to the client the sign-in started with.
  const app = await ownGoogleApp(parsed.tenantId, pending.client_id);
  if (!app || app.id !== pending.client_id) {
    await failGoogleSignIn(row, parsed.nonce, "The Google Cloud project this sign-in started with is no longer this agent computer's. Connect again.");
    return { ok: false, error: "the Google Cloud project this sign-in started with is no longer this agent computer's" };
  }
  const exchanged = await exchangeCode(input.code, app);
  if (!exchanged.ok) {
    await failGoogleSignIn(row, parsed.nonce, `Sign-in failed: ${exchanged.error.slice(0, 300)}`);
    return { ok: false, error: exchanged.error };
  }
  const parts = grantedParts(exchanged.scope);
  if (!parts.analytics && !parts.searchConsole) {
    await failGoogleSignIn(row, parsed.nonce, "Google Analytics and Search Console were both left unticked on Google's screen. Connect again and keep them ticked.");
    return {
      ok: false,
      error: "Google Analytics and Search Console were both left unticked on Google's screen. Connect again and keep them ticked.",
    };
  }

  const [email, apisOff] = await Promise.all([
    fetchGoogleEmail(exchanged.accessToken),
    // A project made by hand may not have every API on yet: find out now, so
    // the card can say so, rather than the agent's first report failing.
    analyticsApisTurnedOff(exchanged.accessToken, exchanged.scope ?? SCOPE),
  ]);
  const error = await finishGoogleSignIn(row, parsed.nonce, {
    connected_by_user_id: parsed.connectedBy,
    oauth_data_enc: encryptJson({
      refresh_token: exchanged.refreshToken,
      access_token: exchanged.accessToken,
      expires_in: exchanged.expiresIn,
      tokens_issued_at: Date.now(),
      client_id: app.id,
      ...(exchanged.scope ? { granted: exchanged.scope } : {}),
      ...(apisOff.length ? { apis_off: apisOff } : {}),
    } satisfies StoredState),
    account_email: email ?? null,
    status: "active",
    error: null,
  });
  if (error) return { ok: false, error };
  return { ok: true, tenantId: parsed.tenantId, ...parts };
}

// --- status / disconnect ---------------------------------------------------

export type GoogleAnalyticsStatus = {
  status: "disconnected" | "pending" | "active" | "error";
  connectedGoogleAppId?: string;
  accountEmail: string | null;
  error: string | null;
  source: "agent" | null;
  /** Which parts the person allowed at sign-in (null while not connected). */
  granted: { analytics: boolean; searchConsole: boolean } | null;
};

export async function getGoogleAnalyticsStatus(
  tenantId: string,
  scope: GoogleAnalyticsCredentialScope,
): Promise<GoogleAnalyticsStatus> {
  const found = scope.agentId
    ? await findAgentRow<Pick<CredsRow, "status" | "account_email" | "error" | "oauth_data_enc">>(
        tenantId,
        scope.agentId,
        "status, account_email, error, oauth_data_enc",
      )
    : null;
  if (!found) return { status: "disconnected", accountEmail: null, error: null, source: null, granted: null };
  const status = (found.status ?? "disconnected") as GoogleAnalyticsStatus["status"];
  const grant = decryptState(found.oauth_data_enc);
  return {
    connectedGoogleAppId: grant.client_id,
    status,
    accountEmail: found.account_email,
    error: found.error,
    source: "agent",
    granted: status === "active" ? grantedParts(grant.granted) : null,
  };
}

export async function disconnectGoogleAnalytics(
  tenantId: string,
  scope: GoogleAnalyticsCredentialScope,
): Promise<void> {
  if (!scope.agentId) return;
  const { error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .delete()
    .eq("tenant_id", tenantId)
    .eq("provider", PROVIDER)
    .eq("agent_id", scope.agentId);
  if (error) throw new Error(`google-analytics disconnect failed: ${error.message}`);
}

// --- mint ------------------------------------------------------------------

export type MintedGoogleAnalyticsToken =
  | {
      ok: true;
      accessToken: string;
      expiresAt: number | null;
      email: string | null;
      analytics: boolean;
      searchConsole: boolean;
      /** The client that issued it: its project holds the APIs and the quota. */
      clientId: string;
    }
  | { ok: false; status: number; error: string };

export async function mintGoogleAnalyticsAccessToken(
  tenantId: string,
  agentId: string,
): Promise<MintedGoogleAnalyticsToken> {
  const admin = supabaseAdmin();
  const row = await findAgentRow<Pick<CredsRow, "id" | "oauth_data_enc" | "status" | "account_email">>(
    tenantId,
    agentId,
    "id, oauth_data_enc, status, account_email",
  );
  if (!row) return { ok: false, status: 404, error: "no google-analytics connection" };
  if (row.status !== "active") return { ok: false, status: 409, error: RECONNECT };
  const tokens = decryptState(row.oauth_data_enc);
  if (!tokens.refresh_token || !tokens.client_id) return { ok: false, status: 409, error: RECONNECT };

  // Only the client that issued a refresh token can refresh it.
  const app = await ownGoogleApp(tenantId, tokens.client_id);
  if (!app || app.id !== tokens.client_id) {
    await admin
      .from("tenant_llm_oauth_creds")
      .update({ status: "error", error: OWN_APP_GONE, updated_at: new Date().toISOString() })
      .eq("id", row.id)
      .eq("oauth_data_enc->>iv", row.oauth_data_enc!.iv);
    return { ok: false, status: 409, error: RECONNECT };
  }

  const issuedAt = tokens.tokens_issued_at ?? 0;
  let expiresAt = tokens.expires_in && issuedAt ? issuedAt + tokens.expires_in * 1000 : null;
  let accessToken = tokens.access_token ?? null;
  if (!accessToken || expiresAt === null || expiresAt < Date.now() + REFRESH_SKEW_MS) {
    const refreshed = await refreshTokens(tokens.refresh_token, app);
    if (!refreshed.ok) {
      // A network failure is not the connection's fault: say "try again", and
      // keep the row active. Google refusing the token is: reconnect.
      if (refreshed.transient) return { ok: false, status: 502, error: refreshed.error };
      await admin
        .from("tenant_llm_oauth_creds")
        .update({
          status: "error",
          error: `Token refresh failed: ${refreshed.error.slice(0, 400)}`,
          updated_at: new Date().toISOString(),
        })
        .eq("id", row.id)
        .eq("oauth_data_enc->>iv", row.oauth_data_enc!.iv);
      return { ok: false, status: 409, error: RECONNECT };
    }
    await admin
      .from("tenant_llm_oauth_creds")
      .update({
        oauth_data_enc: encryptJson({
          ...tokens,
          // Google keeps the refresh token across refreshes; reuse the stored one.
          refresh_token: refreshed.refreshToken ?? tokens.refresh_token,
          access_token: refreshed.accessToken,
          expires_in: refreshed.expiresIn,
          tokens_issued_at: Date.now(),
        } satisfies StoredState),
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id)
      .eq("oauth_data_enc->>iv", row.oauth_data_enc!.iv);
    accessToken = refreshed.accessToken;
    expiresAt = refreshed.expiresIn ? Date.now() + refreshed.expiresIn * 1000 : null;
  }
  return {
    ok: true,
    accessToken,
    expiresAt,
    email: row.account_email,
    ...grantedParts(tokens.granted),
    clientId: app.id,
  };
}

// --- the APIs the app's project has turned off ---------------------------------

/**
 * The Analytics and Search Console APIs the granted scopes need that the
 * token's project has turned off, as service ids. Only Google saying
 * "disabled" counts: an API that can't be reached counts as on.
 */
async function analyticsApisTurnedOff(accessToken: string, granted: string): Promise<string[]> {
  const checks = googleAnalyticsApisForScopes(granted).map(async (api) => {
    try {
      const res = await fetch(api.probe, {
        headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      if (res.status !== 403) return null;
      return saysApiIsOff(res.status, await res.text()) ? api.service : null;
    } catch {
      return null;
    }
  });
  return (await Promise.all(checks)).filter((service): service is string => service !== null);
}

/**
 * The APIs the agent's connection still had turned off when last checked.
 * While any are, each read checks again, so the card's note clears by itself
 * once the person turns them on. Also the client the connection signs in
 * through, for the card's link into that project.
 */
export async function googleAnalyticsApisTurnedOff(
  tenantId: string,
  agentId: string,
): Promise<{ off: string[]; clientId: string | null }> {
  const select = "id, oauth_data_enc, status";
  type Row = Pick<CredsRow, "id" | "oauth_data_enc" | "status">;
  const found = await findAgentRow<Row>(tenantId, agentId, select);
  if (!found || found.status !== "active") return { off: [], clientId: null };
  const stored = decryptState(found.oauth_data_enc);
  const clientId = stored.client_id ?? null;
  if (!stored.apis_off?.length) return { off: [], clientId };

  const minted = await mintGoogleAnalyticsAccessToken(tenantId, agentId);
  if (!minted.ok) return { off: stored.apis_off, clientId };
  const off = await analyticsApisTurnedOff(minted.accessToken, stored.granted ?? SCOPE);
  // The mint above may have saved fresh tokens: read the row again before writing.
  const again = await findAgentRow<Row>(tenantId, agentId, select);
  if (again?.id === found.id && again.status === "active") {
    const fresh = decryptState(again.oauth_data_enc);
    if (fresh.client_id !== stored.client_id) return { off, clientId };
    if (off.length) fresh.apis_off = off;
    else delete fresh.apis_off;
    await supabaseAdmin()
      .from("tenant_llm_oauth_creds")
      .update({ oauth_data_enc: encryptJson(fresh), updated_at: new Date().toISOString() })
      .eq("id", found.id)
      .eq("oauth_data_enc->>iv", again.oauth_data_enc!.iv);
  }
  return { off, clientId };
}

type ExchangeResult =
  | { ok: true; accessToken: string; refreshToken: string; expiresIn?: number; scope?: string }
  | { ok: false; error: string };

async function exchangeCode(code: string, app: OwnGoogleApp): Promise<ExchangeResult> {
  let res: Response;
  try {
    res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: gwsOauthRedirectUri(),
        client_id: app.id,
        client_secret: app.secret,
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
    return { ok: false, error: "token response missing access or refresh token" };
  }
  return {
    ok: true,
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresIn: json.expires_in,
    ...(typeof json.scope === "string" ? { scope: json.scope } : {}),
  };
}

type RefreshResult =
  | { ok: true; accessToken: string; refreshToken?: string; expiresIn?: number }
  | { ok: false; error: string; transient: boolean };

async function refreshTokens(refreshToken: string, app: OwnGoogleApp): Promise<RefreshResult> {
  let res: Response;
  try {
    res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: app.id,
        client_secret: app.secret,
        refresh_token: refreshToken,
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err), transient: true };
  }
  const text = await res.text();
  if (!res.ok) return { ok: false, error: `${res.status} ${text.slice(0, 300)}`, transient: res.status >= 500 };
  try {
    const json = JSON.parse(text) as { access_token?: string; refresh_token?: string; expires_in?: number };
    if (!json.access_token) return { ok: false, error: "refresh response had no access_token", transient: false };
    return { ok: true, accessToken: json.access_token, refreshToken: json.refresh_token, expiresIn: json.expires_in };
  } catch {
    return { ok: false, error: "refresh response was not JSON", transient: true };
  }
}

async function fetchGoogleEmail(accessToken: string): Promise<string | undefined> {
  try {
    const res = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return undefined;
    return ((await res.json()) as { email?: string }).email;
  } catch {
    return undefined;
  }
}
