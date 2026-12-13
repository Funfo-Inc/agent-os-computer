import "server-only";

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { serverEnv } from "@/env";
import { mayRevokeYoutubeGrant } from "@/lib/connections/youtube-data-rules";
import {
  YOUTUBE_SCOPES,
  youtubeScopeProblem,
  type YoutubeStoredToken,
} from "@/lib/connections/youtube-token";
import { oauthCallbackUrl } from "@/lib/oauth/callback-url";
import { supabaseAdmin } from "@/lib/supabase/server";

import { decryptJson, encryptJson, requireSigningKey, type EncryptedEnvelope } from "./crypto";
import { recordYoutubeDataDeletion } from "./youtube-data-deletion";
import type { OAuthStart } from "@/lib/oauth/callback-rules";

/**
 * YouTube OAuth — control-plane half of the per-agent `youtube` lane.
 *
 * Runs on the Agent OS Google app (Cloud project 251058045443, the one being
 * verified for Workspace, Business Profile and YouTube in one submission —
 * docs/plans/app-verification.md), through its OWN OAuth client:
 * GOOGLE_YOUTUBE_OAUTH_CLIENT_ID / _SECRET, with no fallback to the Workspace
 * or Business Profile client (2026-11-10). Google revokes a person's
 * whole grant to a client, not one token, so on a shared client a YouTube
 * disconnect could not revoke without ending that person's other Google
 * connections. A client of its own in the same project shares the verified
 * consent screen and keeps the grant YouTube's alone. The project needs the
 * YouTube Data API v3 and the YouTube Analytics API enabled, and
 * `/api/youtube/oauth/callback` among this client's redirect URIs.
 *
 * Scopes (`YOUTUBE_SCOPES`): `youtube.force-ssl` covers everything the tools
 * do on the channel — upload, edit, delete, thumbnails, playlists, reading,
 * replying to and moderating comments — and `yt-analytics.readonly` the
 * numbers. Both are sensitive, not restricted, so verification needs no
 * security assessment. `include_granted_scopes` is deliberately OFF: the
 * token the agent computer receives carries the YouTube scopes and nothing a
 * person granted this client at another time.
 *
 * A Google account can own several channels (brand accounts). Google's consent
 * asks which one, and the token acts as that channel: the callback reads
 * `channels?mine=true` and stores its id and title. An account with no channel
 * can't connect.
 *
 * Credential scoping (docs/plans/per-agent-auth.md): the connection belongs to
 * the AGENT — one `tenant_llm_oauth_creds` row keyed (tenant_id,
 * provider='youtube', agent_id), `connected_by_user_id` recording who signed
 * in. No member rows and no fallback: the token IS the channel the agent runs.
 * The refresh token never leaves the control plane; the runtime pulls a
 * short-lived access token per call (`/api/runtime/youtube/token`). Refresh
 * tokens are bound to the client that issued them, so the envelope records
 * `client_id` and a connection made under another client reads as needing a
 * reconnect.
 */

const PROVIDER = "youtube";

const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
const YOUTUBE_CHANNELS_URL = "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true";

const REFRESH_SKEW_MS = 120_000;

export type YoutubeOauthClient = { clientId: string; clientSecret: string };

export function youtubeOauthClient(): YoutubeOauthClient | null {
  // Its own client or none: see the header for why it never borrows another.
  const env = serverEnv();
  const clientId = env.googleYoutubeOauthClientId ?? null;
  const clientSecret = env.googleYoutubeOauthClientSecret ?? null;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export function youtubeOauthConfigured(): boolean {
  return youtubeOauthClient() !== null;
}

function redirectUri(): string {
  return oauthCallbackUrl("/api/youtube/oauth/callback");
}

function stateSecret(): string {
  return requireSigningKey();
}

// --- signed state ----------------------------------------------------------
// `tenantId.agentId.connectedBy.nonce` — UUIDs and base64url, so `.` is safe.

type ParsedState = { tenantId: string; agentId: string; connectedBy: string; nonce: string };

function signState(state: ParsedState): string {
  const payload = `${state.tenantId}.${state.agentId}.${state.connectedBy}.${state.nonce}`;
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
  if (parts.length !== 4 || !parts.every(Boolean)) return null;
  return { tenantId: parts[0]!, agentId: parts[1]!, connectedBy: parts[2]!, nonce: parts[3]! };
}

/**
 * What a callback's `state` says about its connection, for the checks every
 * callback makes before it saves a token (`oauth/callback-gate.ts`). Null when
 * the state is not one this app signed.
 */
export function peekYoutubeOAuthState(state: string): OAuthStart | null {
  const parsed = verifyState(state);
  if (!parsed) return null;
  return { provider: PROVIDER, tenantId: parsed.tenantId, agentId: parsed.agentId, starterUserId: parsed.connectedBy };
}

// --- storage ---------------------------------------------------------------

type StoredYoutubeState = Partial<YoutubeStoredToken> & { oauth_state?: string };

type CredsRow = {
  id: string;
  oauth_data_enc: EncryptedEnvelope | null;
  account_email: string | null;
  status: "pending" | "active" | "error" | null;
  error: string | null;
};

function decryptState(envelope: EncryptedEnvelope | null): StoredYoutubeState {
  if (!envelope) return {};
  try {
    return decryptJson<StoredYoutubeState>(envelope);
  } catch {
    return {};
  }
}

async function findAgentRow(tenantId: string, agentId: string): Promise<CredsRow | null> {
  const { data, error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .select("id, oauth_data_enc, account_email, status, error")
    .eq("tenant_id", tenantId)
    .eq("provider", PROVIDER)
    .eq("agent_id", agentId)
    .maybeSingle<CredsRow>();
  if (error) throw new Error(`youtube connection lookup failed: ${error.message}`);
  return data ?? null;
}

async function markRow(id: string, error: string): Promise<void> {
  await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .update({ status: "error", error: error.slice(0, 500), updated_at: new Date().toISOString() })
    .eq("id", id);
}

// --- start -----------------------------------------------------------------

export async function startYoutubeConnect(input: {
  tenantId: string;
  agentId: string;
  /** Who is signing in — the Google account whose channel the agent will run, and the audit stamp. */
  connectedBy: string;
}): Promise<{ authUrl: string }> {
  const client = youtubeOauthClient();
  if (!client) {
    throw new Error(
      "YouTube isn't set up on this Agent OS deployment yet (no Google OAuth client is configured).",
    );
  }
  const nonce = randomBytes(16).toString("base64url");
  const state = signState({
    tenantId: input.tenantId,
    agentId: input.agentId,
    connectedBy: input.connectedBy,
    nonce,
  });
  // A reconnect keeps the live token until the new one lands: only the nonce
  // is added, so an abandoned popup doesn't sign the agent out.
  const existing = await findAgentRow(input.tenantId, input.agentId);
  if (existing) {
    const kept = decryptState(existing.oauth_data_enc);
    const { error } = await supabaseAdmin()
      .from("tenant_llm_oauth_creds")
      .update({
        oauth_data_enc: encryptJson({ ...kept, oauth_state: nonce }),
        updated_at: new Date().toISOString(),
      })
      .eq("id", existing.id);
    if (error) throw new Error(`youtube connect start failed: ${error.message}`);
  } else {
    const { error } = await supabaseAdmin()
      .from("tenant_llm_oauth_creds")
      .insert({
        tenant_id: input.tenantId,
        agent_id: input.agentId,
        // owner_user_id is the member-row key; NULL keeps this row out of
        // every member lookup.
        owner_user_id: null,
        connected_by_user_id: input.connectedBy,
        provider: PROVIDER,
        oauth_data_enc: encryptJson({ oauth_state: nonce }),
        status: "pending",
        error: null,
        updated_at: new Date().toISOString(),
      });
    if (error) throw new Error(`youtube connect start failed: ${error.message}`);
  }

  const authUrl = new URL(GOOGLE_AUTHORIZE_URL);
  authUrl.search = new URLSearchParams({
    response_type: "code",
    client_id: client.clientId,
    redirect_uri: redirectUri(),
    scope: YOUTUBE_SCOPES.join(" "),
    state,
    // offline + consent: a refresh token every time, and Google's channel
    // picker for accounts with brand-account channels.
    access_type: "offline",
    prompt: "consent select_account",
  }).toString();
  return { authUrl: authUrl.toString() };
}

// --- callback --------------------------------------------------------------

export type YoutubeComplete =
  | { ok: true; channelTitle: string | null }
  | { ok: false; error: string };

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export async function completeYoutubeOAuth(input: {
  code: string;
  state: string;
  fetchImpl?: FetchLike;
}): Promise<YoutubeComplete> {
  const doFetch = input.fetchImpl ?? fetch;
  const parsed = verifyState(input.state);
  if (!parsed) return { ok: false, error: "invalid or tampered state" };
  const row = await findAgentRow(parsed.tenantId, parsed.agentId);
  if (!row) return { ok: false, error: "connection was not started" };
  const pending = decryptState(row.oauth_data_enc);
  if (!pending.oauth_state || pending.oauth_state !== parsed.nonce) {
    return { ok: false, error: "state does not match a pending connection" };
  }
  const client = youtubeOauthClient();
  if (!client) return { ok: false, error: "YouTube isn't set up on this Agent OS deployment" };

  const exchanged = await exchangeCode(input.code, client, doFetch);
  if (!exchanged.ok) {
    await markRow(row.id, `Sign-in failed: ${exchanged.error}`);
    return { ok: false, error: exchanged.error };
  }
  const scopeProblem = youtubeScopeProblem(exchanged.scope);
  if (scopeProblem) {
    await markRow(row.id, scopeProblem);
    return { ok: false, error: scopeProblem };
  }
  const channel = await fetchChannel(exchanged.accessToken, doFetch);
  if (!channel.ok) {
    await markRow(row.id, channel.error);
    return { ok: false, error: channel.error };
  }
  const email = await fetchEmail(exchanged.accessToken, doFetch);

  const token: YoutubeStoredToken = {
    refresh_token: exchanged.refreshToken,
    access_token: exchanged.accessToken,
    expires_in: exchanged.expiresIn,
    tokens_issued_at: Date.now(),
    scope: exchanged.scope,
    channel_id: channel.id,
    channel_title: channel.title,
    email,
    client_id: client.clientId,
  };
  const { error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .update({
      oauth_data_enc: encryptJson(token),
      account_id: channel.id,
      account_email: email,
      connected_by_user_id: parsed.connectedBy,
      status: "active",
      error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true, channelTitle: channel.title };
}

type ExchangeResult =
  | { ok: true; accessToken: string; refreshToken: string; expiresIn: number; scope: string }
  | { ok: false; error: string };

async function exchangeCode(code: string, client: YoutubeOauthClient, doFetch: FetchLike): Promise<ExchangeResult> {
  let res: Response;
  try {
    res = await doFetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri(),
        client_id: client.clientId,
        client_secret: client.clientSecret,
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  const text = await res.text();
  let json: {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  } = {};
  try {
    json = JSON.parse(text);
  } catch {
    // fall through to the checks below
  }
  if (!res.ok || !json.access_token) {
    const reason = json.error_description || json.error || text.slice(0, 200) || `HTTP ${res.status}`;
    return { ok: false, error: `Google refused the sign-in: ${reason}` };
  }
  if (!json.refresh_token) {
    // prompt=consent should always return one; without it nothing can be minted later.
    return { ok: false, error: "Google didn't return a refresh token. Try connecting again." };
  }
  return {
    ok: true,
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresIn: typeof json.expires_in === "number" && json.expires_in > 0 ? json.expires_in : 3600,
    scope: json.scope ?? "",
  };
}

type ChannelResult = { ok: true; id: string; title: string | null } | { ok: false; error: string };

async function fetchChannel(accessToken: string, doFetch: FetchLike): Promise<ChannelResult> {
  try {
    const res = await doFetch(YOUTUBE_CHANNELS_URL, {
      headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => null)) as {
      items?: Array<{ id?: string; snippet?: { title?: string } }>;
      error?: { message?: string; errors?: Array<{ reason?: string }> };
    } | null;
    if (!res.ok) {
      const reason = body?.error?.errors?.[0]?.reason;
      if (reason === "youtubeSignupRequired") {
        return {
          ok: false,
          error: "This Google account has no YouTube channel. Create one at youtube.com, then connect again.",
        };
      }
      if (reason === "accessNotConfigured" || /has not been used|is disabled/i.test(body?.error?.message ?? "")) {
        return {
          ok: false,
          error: "The YouTube Data API isn't enabled for the Agent OS Google app yet. Ask the Agent OS team to enable it.",
        };
      }
      return { ok: false, error: `YouTube didn't say which channel signed in (HTTP ${res.status})` };
    }
    const channel = body?.items?.[0];
    if (!channel?.id) {
      return {
        ok: false,
        error: "This Google account has no YouTube channel. Create one at youtube.com (or pick the channel when Google asks), then connect again.",
      };
    }
    return { ok: true, id: channel.id, title: channel.snippet?.title?.trim() || null };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function fetchEmail(accessToken: string, doFetch: FetchLike): Promise<string | null> {
  try {
    const res = await doFetch(GOOGLE_USERINFO_URL, {
      headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { email?: string };
    return body.email?.trim() || null;
  } catch {
    return null;
  }
}

// --- status / disconnect ---------------------------------------------------

export type YoutubeStatus = {
  status: "disconnected" | "pending" | "active" | "error";
  /** "Channel · email", the identity the card shows. */
  accountEmail: string | null;
  error: string | null;
  source: "agent" | null;
};

export async function getYoutubeStatus(tenantId: string, agentId: string): Promise<YoutubeStatus> {
  const row = await findAgentRow(tenantId, agentId);
  if (!row) return { status: "disconnected", accountEmail: null, error: null, source: null };
  const token = decryptState(row.oauth_data_enc);
  const identity = [token.channel_title, token.email ?? row.account_email].filter(Boolean).join(" · ");
  return {
    status: (row.status ?? "disconnected") as YoutubeStatus["status"],
    accountEmail: identity || null,
    error: row.error,
    source: "agent",
  };
}

/**
 * Forget the agent's tokens, and ask Google to revoke the refresh token so the
 * grant disappears from the person's Google account too (best effort — the
 * row is deleted either way).
 */
/**
 * Disconnect: remove the stored tokens, revoke the grant at Google when
 * nothing else stands on it, and record that what the agent stored from
 * YouTube must go (within 7 days: the YouTube API Services Developer
 * Policies, III.D.2). docs/data-deletion.md, "YouTube".
 */
export async function disconnectYoutube(
  tenantId: string,
  agentId: string,
  options: { requestedBy?: string | null; fetchImpl?: FetchLike } = {},
): Promise<{ revokedAtGoogle: boolean; deletionJobId: string | null }> {
  const row = await findAgentRow(tenantId, agentId);
  const token = row ? decryptState(row.oauth_data_enc) : {};
  const { error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .delete()
    .eq("tenant_id", tenantId)
    .eq("provider", PROVIDER)
    .eq("agent_id", agentId);
  if (error) throw new Error(`youtube disconnect failed: ${error.message}`);

  let revokedAtGoogle = false;
  if (token.refresh_token && (await mayRevokeGrant(token.email ?? row?.account_email ?? null))) {
    revokedAtGoogle = await (options.fetchImpl ?? fetch)(
      `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token.refresh_token)}`,
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        signal: AbortSignal.timeout(10_000),
      },
    )
      .then((res) => res.ok)
      .catch(() => false);
  }
  // Only a connection that existed can have brought data in.
  const deletionJobId = row
    ? await recordYoutubeDataDeletion({ tenantId, agentId, reason: "disconnect", requestedBy: options.requestedBy })
    : null;
  return { revokedAtGoogle, deletionJobId };
}

/**
 * Google revokes a person's whole grant to the OAuth client, so another agent
 * the same person connected to YouTube would stop too. Look for one first
 * (the row being disconnected is already gone). YouTube has its own client,
 * so their other Google connections are not on this grant.
 */
async function mayRevokeGrant(email: string | null): Promise<boolean> {
  // Without the account we cannot tell what else stands on the grant.
  if (!email) return false;
  const { count, error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .select("id", { count: "exact", head: true })
    .eq("provider", PROVIDER)
    .eq("account_email", email);
  if (error) return false;
  return mayRevokeYoutubeGrant({ otherYoutubeConnections: count ?? 0 });
}

// --- mint ------------------------------------------------------------------

export type MintedYoutubeToken =
  | {
      ok: true;
      accessToken: string;
      expiresAt: number;
      channelId: string;
      channelTitle: string | null;
      email: string | null;
    }
  | { ok: false; status: number; error: string };

const RECONNECT = "the YouTube connection needs to be reconnected";

export async function mintYoutubeAccessToken(
  tenantId: string,
  agentId: string,
  fetchImpl: FetchLike = fetch,
): Promise<MintedYoutubeToken> {
  const row = await findAgentRow(tenantId, agentId);
  if (!row) return { ok: false, status: 404, error: "this agent has no YouTube connection" };
  if (row.status !== "active") return { ok: false, status: 409, error: row.error ?? RECONNECT };
  const token = decryptState(row.oauth_data_enc);
  if (!token.refresh_token || !token.channel_id) return { ok: false, status: 409, error: RECONNECT };
  const client = youtubeOauthClient();
  if (!client) return { ok: false, status: 409, error: "YouTube isn't set up on this Agent OS deployment" };
  if (token.client_id && token.client_id !== client.clientId) {
    // The deployment moved to another Google client; this refresh token can't be used with it.
    await markRow(row.id, "Agent OS switched Google apps; reconnect YouTube to keep this agent working.");
    return { ok: false, status: 409, error: RECONNECT };
  }

  const issuedAt = token.tokens_issued_at ?? 0;
  let expiresAt = token.expires_in && issuedAt ? issuedAt + token.expires_in * 1000 : 0;
  let accessToken = token.access_token ?? null;
  if (!accessToken || expiresAt < Date.now() + REFRESH_SKEW_MS) {
    const refreshed = await refreshAccessToken(token.refresh_token, client, fetchImpl);
    if (!refreshed.ok) {
      if (refreshed.revoked) {
        await markRow(
          row.id,
          "Google no longer accepts this sign-in (access was removed in the Google account, or the password changed). Reconnect YouTube.",
        );
        // The consent is gone, so what was stored under it must go too
        // (within 30 days when it was revoked on Google's side). The row is
        // no longer active, so this is recorded once.
        await recordYoutubeDataDeletion({ tenantId, agentId, reason: "revoked_at_provider" });
        return { ok: false, status: 409, error: RECONNECT };
      }
      return { ok: false, status: 502, error: `Google didn't refresh the YouTube sign-in: ${refreshed.error}` };
    }
    accessToken = refreshed.accessToken;
    expiresAt = Date.now() + refreshed.expiresIn * 1000;
    await supabaseAdmin()
      .from("tenant_llm_oauth_creds")
      .update({
        oauth_data_enc: encryptJson({
          // Google keeps the refresh token across refreshes unless it rotates one.
          refresh_token: refreshed.refreshToken ?? token.refresh_token,
          access_token: refreshed.accessToken,
          expires_in: refreshed.expiresIn,
          tokens_issued_at: Date.now(),
          scope: token.scope ?? "",
          channel_id: token.channel_id,
          channel_title: token.channel_title ?? null,
          email: token.email ?? null,
          client_id: token.client_id ?? client.clientId,
        } satisfies YoutubeStoredToken),
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id);
  }
  return {
    ok: true,
    accessToken,
    expiresAt,
    channelId: token.channel_id,
    channelTitle: token.channel_title ?? null,
    email: token.email ?? row.account_email ?? null,
  };
}

type RefreshResult =
  | { ok: true; accessToken: string; refreshToken?: string; expiresIn: number }
  | { ok: false; error: string; revoked: boolean };

async function refreshAccessToken(
  refreshToken: string,
  client: YoutubeOauthClient,
  doFetch: FetchLike,
): Promise<RefreshResult> {
  let res: Response;
  try {
    res = await doFetch(GOOGLE_TOKEN_URL, {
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
    return { ok: false, error: err instanceof Error ? err.message : String(err), revoked: false };
  }
  const text = await res.text();
  let json: { access_token?: string; refresh_token?: string; expires_in?: number; error?: string } = {};
  try {
    json = JSON.parse(text);
  } catch {
    // fall through
  }
  if (!res.ok || !json.access_token) {
    // `invalid_grant` = revoked, expired or the password changed: only a new sign-in fixes it.
    return { ok: false, error: json.error ?? `HTTP ${res.status}`, revoked: json.error === "invalid_grant" };
  }
  return {
    ok: true,
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresIn: typeof json.expires_in === "number" && json.expires_in > 0 ? json.expires_in : 3600,
  };
}
