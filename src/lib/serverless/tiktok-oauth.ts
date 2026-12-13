import "server-only";

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { serverEnv } from "@/env";
import {
  TIKTOK_SCOPES,
  tiktokScopeProblem,
  type TiktokStoredToken,
} from "@/lib/connections/tiktok-token";
import { recordConnectionDataDeletion } from "@/lib/data-deletion/connection";
import { oauthCallbackUrl } from "@/lib/oauth/callback-url";
import { supabaseAdmin } from "@/lib/supabase/server";
import {
  mintTiktokToken,
  type MintedTiktokToken,
  type StoredTiktokState,
  type TiktokConnectionStore,
} from "@/lib/tiktok/token-refresh";

import { decryptJson, encryptJson, requireSigningKey, type EncryptedEnvelope } from "./crypto";
import type { OAuthStart } from "@/lib/oauth/callback-rules";

/**
 * TikTok OAuth — control-plane half of the per-agent `tiktok` lane.
 *
 * Runs on the Agent OS app at developers.tiktok.com (TIKTOK_CLIENT_KEY /
 * _SECRET; Login Kit for Web plus the Content Posting API). TikTok's web
 * sign-in has no PKCE and takes only registered, static https redirect URIs,
 * so there is no localhost sign-in: `/api/tiktok/oauth/callback` on the
 * production origin (or OAUTH_CALLBACK_ORIGIN) is the one that works.
 *
 * Scopes (`TIKTOK_SCOPES`): profile, counts, the public video list, posting
 * (`video.publish`) and drafts to the inbox (`video.upload`). TikTok lets a
 * person switch individual permissions off on its screen; a sign-in that left
 * one out is refused, since every tool would fail one by one.
 *
 * Credential scoping (docs/plans/per-agent-auth.md): the connection belongs
 * to the AGENT — one `tenant_llm_oauth_creds` row keyed (tenant_id,
 * provider='tiktok', agent_id), with the account's open_id in `account_id`
 * (the webhook names it) and its @username in `account_email` (what the card
 * shows). The refresh token never leaves the control plane; the agent
 * computer pulls a short-lived access token per call
 * (`/api/runtime/tiktok/token`).
 *
 * The refresh token ROTATES: each refresh returns a new one and the old one
 * stops working, and a second refresh with the old one is refused. Renewal
 * is therefore one caller at a time, and every write to the row here is a
 * compare-and-set on `updated_at` (src/lib/tiktok/token-refresh.ts has the
 * rules and their tests). Token lifetimes come from TikTok's answer, never
 * from constants (they changed in November 2026).
 *
 * What the agent stored from TikTok is deleted when the connection ends
 * (docs/data-deletion.md, "TikTok"): on disconnect, and when TikTok's webhook
 * says access was removed on its side.
 */

const PROVIDER = "tiktok";

const TIKTOK_AUTHORIZE_URL = "https://www.tiktok.com/v2/auth/authorize/";
const TIKTOK_TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/";
const TIKTOK_REVOKE_URL = "https://open.tiktokapis.com/v2/oauth/revoke/";
const TIKTOK_USER_URL = "https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,username";
const TIKTOK_CREATOR_INFO_URL = "https://open.tiktokapis.com/v2/post/publish/creator_info/query/";

/** How long a sign-in may take between pressing Connect and coming back. */
const STATE_MAX_AGE_MS = 15 * 60_000;
/** Well under token-refresh.ts's CLAIM_HOLD_MS: a claim must outlive its request. */
const TOKEN_TIMEOUT_MS = 10_000;
/** TikTok's `authorization.removed` reason for a removal our own revoke caused. */
const REASON_DEVELOPER_REVOKED = 5;

export const TIKTOK_REMOVED_MESSAGE =
  "Access to this TikTok account was removed on TikTok's side. Connect TikTok again to keep posting.";

export type TiktokClient = { clientKey: string; clientSecret: string };

export function tiktokClient(): TiktokClient | null {
  const env = serverEnv();
  return env.tiktokClientKey && env.tiktokClientSecret
    ? { clientKey: env.tiktokClientKey, clientSecret: env.tiktokClientSecret }
    : null;
}

export function tiktokConfigured(): boolean {
  return tiktokClient() !== null;
}

function redirectUri(): string {
  return oauthCallbackUrl("/api/tiktok/oauth/callback");
}

function stateSecret(): string {
  return requireSigningKey();
}

// --- signed state ----------------------------------------------------------
// `tenantId.agentId.connectedBy.nonce.issuedAtMs` — UUIDs, base64url and
// digits, so `.` is safe. The time is signed with the rest: a sign-in link
// that was started long ago (left in a tab, or captured) is refused.

type ParsedState = { tenantId: string; agentId: string; connectedBy: string; nonce: string; issuedAt: number };

function signState(state: ParsedState): string {
  const payload = `${state.tenantId}.${state.agentId}.${state.connectedBy}.${state.nonce}.${state.issuedAt}`;
  const sig = createHmac("sha256", stateSecret()).update(payload).digest("base64url");
  return `${Buffer.from(payload).toString("base64url")}.${sig}`;
}

function verifyState(state: string, now = Date.now()): ParsedState | "expired" | null {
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
  if (parts.length !== 5 || !parts.every(Boolean) || !/^\d+$/.test(parts[4]!)) return null;
  const issuedAt = Number(parts[4]);
  if (now - issuedAt > STATE_MAX_AGE_MS || issuedAt - now > 60_000) return "expired";
  return { tenantId: parts[0]!, agentId: parts[1]!, connectedBy: parts[2]!, nonce: parts[3]!, issuedAt };
}

/**
 * What a callback's `state` says about its connection, for the checks every
 * callback makes before it saves a token (`oauth/callback-gate.ts`). Null when
 * the state is not one this app signed.
 */
export function peekTiktokOAuthState(state: string): OAuthStart | null {
  const parsed = verifyState(state);
  if (!parsed || parsed === "expired") return null;
  return { provider: PROVIDER, tenantId: parsed.tenantId, agentId: parsed.agentId, starterUserId: parsed.connectedBy };
}

// --- storage ---------------------------------------------------------------

type CredsRow = {
  id: string;
  tenant_id: string;
  agent_id: string | null;
  oauth_data_enc: EncryptedEnvelope | null;
  account_email: string | null;
  status: "pending" | "active" | "error" | null;
  error: string | null;
  updated_at: string;
};

const ROW_COLUMNS = "id, tenant_id, agent_id, oauth_data_enc, account_email, status, error, updated_at";

function decryptState(envelope: EncryptedEnvelope | null): StoredTiktokState {
  if (!envelope) return {};
  try {
    return decryptJson<StoredTiktokState>(envelope);
  } catch {
    return {};
  }
}

async function findAgentRow(tenantId: string, agentId: string): Promise<CredsRow | null> {
  const { data, error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .select(ROW_COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("provider", PROVIDER)
    .eq("agent_id", agentId)
    .maybeSingle<CredsRow>();
  if (error) throw new Error(`tiktok connection lookup failed: ${error.message}`);
  return data ?? null;
}

async function findRowById(id: string): Promise<CredsRow | null> {
  const { data, error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .select(ROW_COLUMNS)
    .eq("id", id)
    .eq("provider", PROVIDER)
    .maybeSingle<CredsRow>();
  if (error) throw new Error(`tiktok connection lookup failed: ${error.message}`);
  return data ?? null;
}

/**
 * An `updated_at` that is certainly not the one it replaces: every write to a
 * connection is "only if `updated_at` is still what I read", so two writes in
 * the same millisecond must not look like one.
 */
function stampAfter(previous: string): string {
  const prior = Date.parse(previous);
  return new Date(Math.max(Date.now(), Number.isFinite(prior) ? prior + 1 : 0)).toISOString();
}

/**
 * Mark the connection as needing a new sign-in, only if nobody changed the
 * row since it was read: a sign-in that finishes between the read and the
 * mark must not be marked broken with its new tokens in it. False when
 * someone did change it.
 */
async function markRowIfUnchanged(row: Pick<CredsRow, "id" | "updated_at">, error: string): Promise<boolean> {
  const { data, error: failed } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .update({ status: "error", error: error.slice(0, 500), updated_at: stampAfter(row.updated_at) })
    .eq("id", row.id)
    .eq("updated_at", row.updated_at)
    .select("id");
  if (failed) throw new Error(`tiktok connection mark failed: ${failed.message}`);
  return (data ?? []).length > 0;
}

/**
 * Write the row's stored state, only if nobody changed the row since it was
 * read. Returns the new `updated_at`, or null when someone did.
 */
async function writeStateIfUnchanged(row: Pick<CredsRow, "id" | "updated_at">, state: StoredTiktokState): Promise<string | null> {
  const { data, error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .update({ oauth_data_enc: encryptJson(state), updated_at: stampAfter(row.updated_at) })
    .eq("id", row.id)
    .eq("updated_at", row.updated_at)
    .select("updated_at");
  if (error) throw new Error(`tiktok connection write failed: ${error.message}`);
  return (data as Array<{ updated_at: string }> | null)?.[0]?.updated_at ?? null;
}

/**
 * Is another agent connected to this TikTok account? TikTok's revoke is
 * documented as ending the person's authorization of the app, not one token,
 * so it is only called for an account no other connection uses.
 */
async function accountConnectedElsewhere(openId: string, exceptRowId: string): Promise<boolean> {
  const { count, error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .select("id", { count: "exact", head: true })
    .eq("provider", PROVIDER)
    .eq("account_id", openId)
    .eq("status", "active")
    .neq("id", exceptRowId);
  // Can't tell: don't revoke. Our stored tokens are deleted either way.
  if (error) return true;
  return (count ?? 0) > 0;
}

async function revokeAtTiktok(accessToken: string, client: TiktokClient, doFetch: FetchLike): Promise<boolean> {
  return doFetch(TIKTOK_REVOKE_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "cache-control": "no-cache" },
    body: new URLSearchParams({ client_key: client.clientKey, client_secret: client.clientSecret, token: accessToken }),
    signal: AbortSignal.timeout(10_000),
  })
    .then((res) => res.ok)
    .catch(() => false);
}

// --- start -----------------------------------------------------------------

export async function startTiktokConnect(input: {
  tenantId: string;
  agentId: string;
  /** Who is signing in: the audit stamp. */
  connectedBy: string;
}): Promise<{ authUrl: string }> {
  const client = tiktokClient();
  if (!client) throw new Error("TikTok isn't set up on this Agent OS deployment yet (no TikTok app is configured).");
  const nonce = randomBytes(16).toString("base64url");
  const state = signState({
    tenantId: input.tenantId,
    agentId: input.agentId,
    connectedBy: input.connectedBy,
    nonce,
    issuedAt: Date.now(),
  });
  // A reconnect keeps the live token until the new one lands: only the nonce
  // is added, so an abandoned popup doesn't sign the agent out. Added only if
  // the row is unchanged since it was read: a token refresh finishing in
  // between has stored a new refresh token, and writing the one read here
  // back over it would end the connection.
  let stored = false;
  for (let attempt = 0; attempt < 5 && !stored; attempt += 1) {
    const existing = await findAgentRow(input.tenantId, input.agentId);
    if (existing) {
      const kept = decryptState(existing.oauth_data_enc);
      stored = (await writeStateIfUnchanged(existing, { ...kept, oauth_state: nonce })) !== null;
      continue;
    }
    const { error } = await supabaseAdmin()
      .from("tenant_llm_oauth_creds")
      .insert({
        tenant_id: input.tenantId,
        agent_id: input.agentId,
        // owner_user_id is the member-row key; NULL keeps this row out of every member lookup.
        owner_user_id: null,
        connected_by_user_id: input.connectedBy,
        provider: PROVIDER,
        oauth_data_enc: encryptJson({ oauth_state: nonce }),
        status: "pending",
        error: null,
        updated_at: new Date().toISOString(),
      });
    // 23505: another press of Connect made the row first. Read it and add the nonce.
    if (error && error.code !== "23505") throw new Error(`tiktok connect start failed: ${error.message}`);
    stored = !error;
  }
  if (!stored) throw new Error("tiktok connect start failed: the connection kept changing; try again");

  const authUrl = new URL(TIKTOK_AUTHORIZE_URL);
  authUrl.search = new URLSearchParams({
    client_key: client.clientKey,
    // TikTok takes the scopes comma-separated.
    scope: TIKTOK_SCOPES.join(","),
    response_type: "code",
    redirect_uri: redirectUri(),
    state,
    // Always show TikTok's consent screen, so the person sees which account
    // and which permissions they are connecting.
    disable_auto_auth: "1",
  }).toString();
  return { authUrl: authUrl.toString() };
}

// --- TikTok's token endpoint -----------------------------------------------

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

type TokenResult =
  | {
      ok: true;
      accessToken: string;
      refreshToken: string;
      expiresIn: number;
      refreshExpiresIn: number;
      scope: string;
      openId: string;
    }
  | { ok: false; error: string; revoked: boolean };

async function tokenRequest(params: Record<string, string>, client: TiktokClient, doFetch: FetchLike): Promise<TokenResult> {
  let res: Response;
  try {
    res = await doFetch(TIKTOK_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "cache-control": "no-cache" },
      body: new URLSearchParams({ client_key: client.clientKey, client_secret: client.clientSecret, ...params }),
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err), revoked: false };
  }
  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    refresh_expires_in?: number;
    scope?: string;
    open_id?: string;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || json.error || !json.access_token || !json.refresh_token || !json.open_id) {
    // `invalid_grant`: the refresh token is invalid, expired or revoked. Only a new sign-in fixes it.
    return {
      ok: false,
      error: json.error_description ?? json.error ?? `HTTP ${res.status}`,
      revoked: json.error === "invalid_grant",
    };
  }
  return {
    ok: true,
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresIn: Number(json.expires_in ?? 0),
    refreshExpiresIn: Number(json.refresh_expires_in ?? 0),
    scope: json.scope ?? "",
    openId: json.open_id,
  };
}

async function fetchIdentity(accessToken: string, doFetch: FetchLike): Promise<{ username: string | null; displayName: string | null }> {
  try {
    const res = await doFetch(TIKTOK_USER_URL, {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => null)) as { data?: { user?: { username?: string; display_name?: string } } } | null;
    return { username: json?.data?.user?.username ?? null, displayName: json?.data?.user?.display_name ?? null };
  } catch {
    return { username: null, displayName: null };
  }
}

// --- callback --------------------------------------------------------------

export type TiktokComplete = { ok: true; account: string | null } | { ok: false; error: string };

export async function completeTiktokOAuth(input: { code: string; state: string; fetchImpl?: FetchLike }): Promise<TiktokComplete> {
  const doFetch = input.fetchImpl ?? fetch;
  const parsed = verifyState(input.state);
  if (parsed === "expired") return { ok: false, error: "this sign-in took too long; press Connect again" };
  if (!parsed) return { ok: false, error: "invalid or tampered state" };
  const row = await findAgentRow(parsed.tenantId, parsed.agentId);
  if (!row) return { ok: false, error: "connection was not started" };
  const pending = decryptState(row.oauth_data_enc);
  if (!pending.oauth_state || pending.oauth_state !== parsed.nonce) {
    return { ok: false, error: "state does not match a pending connection" };
  }
  const client = tiktokClient();
  if (!client) return { ok: false, error: "TikTok isn't set up on this Agent OS deployment" };

  // A sign-in that fails must not take a working connection down with it: a
  // reconnect that was abandoned half-way, or a callback that arrives twice,
  // leaves the tokens that still work alone.
  const failed = async (message: string): Promise<void> => {
    if (row.status === "active") return;
    await markRowIfUnchanged(row, message).catch(() => false);
  };

  const exchanged = await tokenRequest(
    { grant_type: "authorization_code", code: input.code, redirect_uri: redirectUri() },
    client,
    doFetch,
  );
  if (!exchanged.ok) {
    await failed(`Sign-in failed: ${exchanged.error}`);
    return { ok: false, error: exchanged.error };
  }
  const scopeProblem = tiktokScopeProblem(exchanged.scope);
  if (scopeProblem) {
    await failed(scopeProblem);
    return { ok: false, error: scopeProblem };
  }
  const identity = await fetchIdentity(exchanged.accessToken, doFetch);

  // Signed in with ANOTHER account than the one this agent was connected to:
  // the old account's consent ends here, so what was stored from it goes.
  // Recorded before the new tokens replace the old ones, and a failure stops
  // the switch (the person presses Connect again).
  // Whatever state the old connection was left in: a second job for data
  // that is already gone finds nothing.
  const previousOpenId = pending.open_id;
  if (previousOpenId && previousOpenId !== exchanged.openId) {
    try {
      await recordConnectionDataDeletion({
        tenantId: parsed.tenantId,
        agentId: parsed.agentId,
        lane: "tiktok",
        toolPrefixes: ["tiktok_"],
        reason: "account_switched",
        requestedBy: parsed.connectedBy,
        strict: true,
      });
    } catch (error) {
      console.error(`[tiktok] could not record the deletion for a switched account on agent ${parsed.agentId}`, error);
      return { ok: false, error: "the previous TikTok account's data could not be scheduled for removal; press Connect again" };
    }
    if (pending.access_token && !(await accountConnectedElsewhere(previousOpenId, row.id))) {
      await revokeAtTiktok(pending.access_token, client, doFetch);
    }
  }

  const now = Date.now();
  const token: TiktokStoredToken = {
    refresh_token: exchanged.refreshToken,
    access_token: exchanged.accessToken,
    expires_in: exchanged.expiresIn,
    refresh_expires_in: exchanged.refreshExpiresIn,
    tokens_issued_at: now,
    signed_in_at: now,
    scope: exchanged.scope,
    open_id: exchanged.openId,
    username: identity.username,
    display_name: identity.displayName,
    client_key: client.clientKey,
  };
  const { data: storedRows, error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .update({
      oauth_data_enc: encryptJson(token),
      account_id: exchanged.openId,
      account_email: identity.username ? `@${identity.username}` : identity.displayName,
      connected_by_user_id: parsed.connectedBy,
      status: "active",
      error: null,
      updated_at: stampAfter(row.updated_at),
    })
    .eq("id", row.id)
    .select("id");
  if (error) return { ok: false, error: error.message };
  if ((storedRows ?? []).length === 0) {
    // Disconnected while the person was on TikTok's screen: there is no
    // connection to store the sign-in in, so it is ended instead of left
    // behind with nothing here that knows about it.
    if (!(await accountConnectedElsewhere(exchanged.openId, row.id))) await revokeAtTiktok(exchanged.accessToken, client, doFetch);
    return { ok: false, error: "the connection was removed while you were signing in; press Connect again" };
  }
  return { ok: true, account: identity.username ? `@${identity.username}` : identity.displayName };
}

// --- status / disconnect ---------------------------------------------------

export type TiktokStatus = {
  status: "disconnected" | "pending" | "active" | "error";
  /** "@username", the identity the card shows. */
  accountEmail: string | null;
  error: string | null;
  source: "agent" | null;
};

export async function getTiktokStatus(tenantId: string, agentId: string): Promise<TiktokStatus> {
  const row = await findAgentRow(tenantId, agentId);
  if (!row) return { status: "disconnected", accountEmail: null, error: null, source: null };
  const token = decryptState(row.oauth_data_enc);
  return {
    status: (row.status ?? "disconnected") as TiktokStatus["status"],
    accountEmail: (token.username ? `@${token.username}` : token.display_name) ?? row.account_email,
    error: row.error,
    source: "agent",
  };
}

/**
 * Disconnect: remove the stored tokens, end the sign-in at TikTok, and record
 * that what the agent stored from TikTok must go.
 *
 * The sign-in is ended at TikTok only when no other agent is connected to the
 * same account (`accountConnectedElsewhere`): then the stored tokens are
 * simply deleted, and the other agent's connection is the account's consent.
 */
export async function disconnectTiktok(
  tenantId: string,
  agentId: string,
  options: { requestedBy?: string | null; fetchImpl?: FetchLike; pause?: (ms: number) => Promise<void> } = {},
): Promise<{ revokedAtTiktok: boolean; deletionJobId: string | null }> {
  const doFetch = options.fetchImpl ?? fetch;
  const client = tiktokClient();
  const row = await findAgentRow(tenantId, agentId);
  const token = row ? decryptState(row.oauth_data_enc) : {};

  let revokeWith: string | null = null;
  if (row && client && token.open_id && !(await accountConnectedElsewhere(token.open_id, row.id))) {
    // TikTok revokes with a live access token, and the stored one lasts two
    // hours. Renew it while the refresh token is still here to renew it with.
    const fresh =
      row.status === "active"
        ? await mintTiktokAccessToken(tenantId, agentId, { fetchImpl: doFetch, pause: options.pause }).catch(() => null)
        : null;
    revokeWith = fresh?.ok ? fresh.accessToken : (token.access_token ?? null);
  }

  // Record what is owed before the row goes. After it, a failed record would
  // leave nothing to retry from: the next press of Disconnect finds no
  // connection. A failure here stops the disconnect, and the person tries again.
  const deletionJobId = row
    ? await recordConnectionDataDeletion({
        tenantId,
        agentId,
        lane: "tiktok",
        toolPrefixes: ["tiktok_"],
        reason: "disconnect",
        requestedBy: options.requestedBy,
        strict: true,
      })
    : null;

  const { error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .delete()
    .eq("tenant_id", tenantId)
    .eq("provider", PROVIDER)
    .eq("agent_id", agentId);
  if (error) throw new Error(`tiktok disconnect failed: ${error.message}`);

  const revokedAtTiktok = revokeWith && client ? await revokeAtTiktok(revokeWith, client, doFetch) : false;
  return { revokedAtTiktok, deletionJobId };
}

/**
 * TikTok says access to an account was removed on its side (the person
 * disconnected Agent OS in the TikTok app, deleted their account, or TikTok
 * ended it). The token is already dead. Record the deletion of what each
 * agent connected to that account stored from it, and mark the connection.
 *
 * `createdAtSeconds` is when TikTok made the event. Deliveries are retried
 * for up to 72 hours, so one can arrive after the person signed in again.
 * The deletion is still owed (the consent the data was stored under ended),
 * but a connection whose sign-in is newer than the event is not marked: it
 * is a new consent, and it works.
 *
 * Throws when a deletion can't be recorded or a connection can't be marked,
 * so the delivery isn't acknowledged and TikTok sends it again.
 */
export async function handleTiktokAuthorizationRemoved(
  openId: string,
  reason: number | null,
  createdAtSeconds: number | null = null,
): Promise<number> {
  // Our own revoke, made by a disconnect that already removed its row and
  // recorded its deletion. Any row stored for the account now is a newer
  // sign-in, and it has lost nothing.
  if (reason === REASON_DEVELOPER_REVOKED) return 0;
  const { data: rows, error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .select(ROW_COLUMNS)
    .eq("provider", PROVIDER)
    .eq("account_id", openId)
    .returns<CredsRow[]>();
  if (error) throw new Error(`tiktok connection lookup failed: ${error.message}`);
  // TikTok dates the event in whole seconds: a sign-in counts as newer only
  // when it is past that second.
  const signedInAfterEvent = (row: CredsRow): boolean => {
    if (!createdAtSeconds) return false;
    const signedInAt = decryptState(row.oauth_data_enc).signed_in_at ?? 0;
    return signedInAt > (createdAtSeconds + 1) * 1000;
  };
  let handled = 0;
  for (const first of rows ?? []) {
    if (!first.agent_id) continue;
    // An earlier delivery of this event finished this connection.
    if (first.status === "error" && first.error === TIKTOK_REMOVED_MESSAGE) continue;
    // Record first. Marked first, a failed record would be skipped as
    // "finished" when TikTok delivers the event again, and the data would stay.
    await recordConnectionDataDeletion({
      tenantId: first.tenant_id,
      agentId: first.agent_id,
      lane: "tiktok",
      toolPrefixes: ["tiktok_"],
      reason: "revoked_at_provider",
      strict: true,
    });
    // Mark it, unless the person has signed in again since. The mark is
    // conditional, so a sign-in that finishes right now is seen, not overwritten.
    let row: CredsRow | null = first;
    let marked = false;
    for (let attempt = 0; attempt < 4 && row && !marked; attempt += 1) {
      if (row.status === "error" && row.error === TIKTOK_REMOVED_MESSAGE) break;
      if (signedInAfterEvent(row)) break;
      marked = await markRowIfUnchanged(row, TIKTOK_REMOVED_MESSAGE);
      if (!marked) row = await findRowById(first.id);
    }
    if (marked) handled += 1;
    else if (row && !signedInAfterEvent(row) && !(row.status === "error" && row.error === TIKTOK_REMOVED_MESSAGE)) {
      throw new Error(`tiktok connection ${first.id} kept changing and could not be marked as removed`);
    }
  }
  if (handled > 0) console.info(`[tiktok] authorization removed (reason ${reason ?? "?"}) for ${handled} connection(s)`);
  return handled;
}

// --- runtime token mint ----------------------------------------------------

export type { MintedTiktokToken };

/** The agent's row, as token-refresh.ts reads and writes it. */
function connectionStore(tenantId: string, agentId: string): TiktokConnectionStore {
  return {
    async read() {
      const row = await findAgentRow(tenantId, agentId);
      if (!row) return null;
      return {
        id: row.id,
        status: row.status,
        error: row.error,
        updatedAt: row.updated_at,
        state: decryptState(row.oauth_data_enc),
      };
    },
    writeIfUnchanged: (connection, state) => writeStateIfUnchanged({ id: connection.id, updated_at: connection.updatedAt }, state),
    markBroken: (connection, error) => markRowIfUnchanged({ id: connection.id, updated_at: connection.updatedAt }, error),
  };
}

/**
 * The agent's access token for one call, renewed when it has run out
 * (src/lib/tiktok/token-refresh.ts).
 */
export async function mintTiktokAccessToken(
  tenantId: string,
  agentId: string,
  options: { fetchImpl?: FetchLike; pause?: (ms: number) => Promise<void> } = {},
): Promise<MintedTiktokToken> {
  const doFetch = options.fetchImpl ?? fetch;
  const client = tiktokClient();
  if (!client) return { ok: false, status: 409, error: "TikTok isn't set up on this Agent OS deployment" };
  return mintTiktokToken({
    store: connectionStore(tenantId, agentId),
    clientKey: client.clientKey,
    refresh: (refreshToken) => tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken }, client, doFetch),
    async onRevoked() {
      await recordConnectionDataDeletion({ tenantId, agentId, lane: "tiktok", toolPrefixes: ["tiktok_"], reason: "revoked_at_provider" });
    },
    async onOrphaned({ accessToken, openId, connectionId }) {
      if (!(await accountConnectedElsewhere(openId, connectionId))) await revokeAtTiktok(accessToken, client, doFetch);
    },
    pause: options.pause ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))),
    now: () => Date.now(),
  });
}

// --- the posting screen ----------------------------------------------------

/**
 * What this account may post right now, for the approval card. TikTok wants
 * it asked fresh each time its posting screen is shown.
 */
export async function fetchTiktokCreatorInfo(
  tenantId: string,
  agentId: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; status: number; error: string; code?: string }> {
  const token = await mintTiktokAccessToken(tenantId, agentId, { fetchImpl });
  if (!token.ok) return token;
  let res: Response;
  try {
    res = await fetchImpl(TIKTOK_CREATOR_INFO_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${token.accessToken}`, "Content-Type": "application/json; charset=UTF-8" },
      body: "{}",
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    return { ok: false, status: 502, error: err instanceof Error ? err.message : String(err) };
  }
  const json = (await res.json().catch(() => null)) as { data?: Record<string, unknown>; error?: { code?: string; message?: string } } | null;
  const code = json?.error?.code ?? (res.ok ? "ok" : `http_${res.status}`);
  if (!res.ok || code !== "ok") {
    return { ok: false, status: res.status === 401 ? 409 : 502, error: json?.error?.message || code, code };
  }
  return { ok: true, data: json?.data ?? {} };
}
