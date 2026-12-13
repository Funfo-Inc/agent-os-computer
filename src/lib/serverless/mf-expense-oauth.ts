import "server-only";

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import {
  MF_EXPENSE_CALLBACK_PATH,
  MF_EXPENSE_ORIGIN,
  MF_EXPENSE_REFRESH_SKEW_MS,
  MF_EXPENSE_SCOPES,
  mfExpenseClientProblem,
  mfExpenseConnectionView,
  mfExpenseIdentity,
  mfExpenseMissingScopes,
  type MfExpenseConnectionView,
  type MfExpenseStored,
} from "@/lib/connections/mf-expense-token";
import { oauthCallbackUrl } from "@/lib/oauth/callback-url";
import { supabaseAdmin } from "@/lib/supabase/server";

import { decryptJson, encryptJson, requireSigningKey, type EncryptedEnvelope } from "./crypto";
import type { OAuthStart } from "@/lib/oauth/callback-rules";

/**
 * Money Forward クラウド経費 OAuth — control-plane half of the per-agent
 * `mf-expense` lane, which powers the runtime's `mf_expense_*` tools.
 *
 * Unlike every other OAuth lane, the app is the CUSTOMER'S: Cloud Expense
 * registers API apps inside a customer's own account (個人設定 → 基本設定 →
 * API連携（開発者向け）), and other integrators (Yoom and the like) have each
 * customer register one too. So the connect card takes the app's Client ID +
 * Client Secret first, stores them encrypted on the agent's row, and only
 * then runs the standard authorization-code flow against
 * expense.moneyforward.com with our callback as the app's Redirect URI. The
 * Money Forward クラウド会計 MCP lane is separate (DCR, api.biz.moneyforward.com)
 * and doesn't reach Cloud Expense at all.
 *
 * Tokens: Doorkeeper issues an access token (about a month) plus a refresh
 * token that ROTATES on every refresh — the old one stops working. The
 * refresh token never leaves the control plane; the runtime pulls the access
 * token per call from /api/runtime/mf-expense/token. Two mints refreshing at
 * once would race on the rotation, so a refusal is re-checked against the row
 * before the connection is marked broken (`mintMfExpenseAccessToken`).
 *
 * Credential scoping (docs/plans/per-agent-auth.md): the connection belongs
 * to the AGENT — one `tenant_llm_oauth_creds` row keyed (tenant_id,
 * provider='mf-expense', agent_id), `connected_by_user_id` recording who
 * signed in. No member-row era and no fallback: the token IS the person whose
 * expenses the agent handles.
 *
 * The signed `state` carries the target so the callback runs with no session
 * — it works in a first-party top-level popup.
 */

const PROVIDER = "mf-expense";

const AUTHORIZE_URL = `${MF_EXPENSE_ORIGIN}/oauth/authorize`;
const TOKEN_URL = `${MF_EXPENSE_ORIGIN}/oauth/token`;
const REVOKE_URL = `${MF_EXPENSE_ORIGIN}/oauth/revoke`;
const API_BASE = `${MF_EXPENSE_ORIGIN}/api/external`;

export function mfExpenseRedirectUri(): string {
  return oauthCallbackUrl(MF_EXPENSE_CALLBACK_PATH);
}

function stateSecret(): string {
  return requireSigningKey();
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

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
export function peekMfExpenseOAuthState(state: string): OAuthStart | null {
  const parsed = verifyState(state);
  if (!parsed) return null;
  return { provider: PROVIDER, tenantId: parsed.tenantId, agentId: parsed.agentId, starterUserId: parsed.connectedBy };
}

// --- storage ---------------------------------------------------------------

type CredsRow = {
  id: string;
  oauth_data_enc: EncryptedEnvelope | null;
  account_email: string | null;
  status: "pending" | "active" | "error" | null;
  error: string | null;
};

function decryptStored(envelope: EncryptedEnvelope | null): Partial<MfExpenseStored> {
  if (!envelope) return {};
  try {
    return decryptJson<Partial<MfExpenseStored>>(envelope);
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
  if (error) throw new Error(`Cloud Expense connection lookup failed: ${error.message}`);
  return data ?? null;
}

async function markRow(id: string, error: string): Promise<void> {
  await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .update({ status: "error", error: error.slice(0, 500), updated_at: new Date().toISOString() })
    .eq("id", id);
}

// --- start (save the app's keys, then hand back the consent URL) ------------

export type MfExpenseStartResult =
  | { ok: true; authUrl: string }
  | { ok: false; status: number; error: string };

/**
 * Save the app's keys when given (a new app drops the old app's tokens — they
 * can't be refreshed with another client), or reuse the saved ones, then
 * return Cloud Expense's consent URL for the popup. A reconnect with the same
 * app keeps the live tokens until the new ones land, so an abandoned popup
 * doesn't sign the agent out.
 */
export async function startMfExpenseConnect(input: {
  tenantId: string;
  agentId: string;
  connectedBy: string;
  clientId?: string | null;
  clientSecret?: string | null;
}): Promise<MfExpenseStartResult> {
  const pastedId = input.clientId?.trim() ?? "";
  const pastedSecret = input.clientSecret?.trim() ?? "";
  const existing = await findAgentRow(input.tenantId, input.agentId);
  const kept = existing ? decryptStored(existing.oauth_data_enc) : {};

  let clientId = kept.client_id ?? "";
  let clientSecret = kept.client_secret ?? "";
  let base: Partial<MfExpenseStored> = kept;
  if (pastedId || pastedSecret) {
    const problem = mfExpenseClientProblem(pastedId, pastedSecret);
    if (problem) return { ok: false, status: 400, error: problem };
    const sameApp = pastedId === kept.client_id && pastedSecret === kept.client_secret;
    clientId = pastedId;
    clientSecret = pastedSecret;
    base = sameApp ? kept : { client_id: pastedId, client_secret: pastedSecret };
  }
  if (!clientId || !clientSecret) {
    return {
      ok: false,
      status: 400,
      error: "Paste the Client ID and Client Secret of the app you registered in Cloud Expense first.",
    };
  }

  const nonce = randomBytes(16).toString("base64url");
  const envelope = encryptJson({ ...base, client_id: clientId, client_secret: clientSecret, oauth_state: nonce });
  const now = new Date().toISOString();
  const signedIn = Boolean(base.refresh_token);
  if (existing) {
    const { error } = await supabaseAdmin()
      .from("tenant_llm_oauth_creds")
      .update({
        oauth_data_enc: envelope,
        // A new app is a fresh start; a reconnect keeps the live state.
        ...(signedIn ? {} : { status: "pending", error: null, account_id: null, account_email: null }),
        updated_at: now,
      })
      .eq("id", existing.id);
    if (error) return { ok: false, status: 500, error: `Couldn't save the Cloud Expense app: ${error.message}` };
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
        oauth_data_enc: envelope,
        status: "pending",
        error: null,
        updated_at: now,
      });
    if (error) return { ok: false, status: 500, error: `Couldn't save the Cloud Expense app: ${error.message}` };
  }

  const state = signState({
    tenantId: input.tenantId,
    agentId: input.agentId,
    connectedBy: input.connectedBy,
    nonce,
  });
  const authUrl = new URL(AUTHORIZE_URL);
  authUrl.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: mfExpenseRedirectUri(),
    response_type: "code",
    scope: MF_EXPENSE_SCOPES.join(" "),
    state,
  }).toString();
  return { ok: true, authUrl: authUrl.toString() };
}

// --- callback --------------------------------------------------------------

export type MfExpenseComplete = { ok: true; identity: string | null } | { ok: false; error: string };

export async function completeMfExpenseOAuth(input: {
  code: string;
  state: string;
  fetchImpl?: FetchLike;
}): Promise<MfExpenseComplete> {
  const doFetch = input.fetchImpl ?? fetch;
  const parsed = verifyState(input.state);
  if (!parsed) return { ok: false, error: "invalid or tampered state" };
  const row = await findAgentRow(parsed.tenantId, parsed.agentId);
  if (!row) return { ok: false, error: "connection was not started" };
  const pending = decryptStored(row.oauth_data_enc);
  if (!pending.oauth_state || pending.oauth_state !== parsed.nonce) {
    return { ok: false, error: "state does not match a pending connection" };
  }
  if (!pending.client_id || !pending.client_secret) {
    return { ok: false, error: "the Cloud Expense app's keys are missing — paste them again" };
  }

  const exchanged = await tokenRequest(
    {
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: mfExpenseRedirectUri(),
      client_id: pending.client_id,
      client_secret: pending.client_secret,
    },
    doFetch,
  );
  if (!exchanged.ok) {
    await markRow(row.id, `Sign-in failed: ${exchanged.error}`);
    return { ok: false, error: exchanged.error };
  }
  const missing = mfExpenseMissingScopes(exchanged.scope);
  if (missing.length > 0) {
    const problem = `Cloud Expense signed you in without ${missing.join(", ")}. Tick it on the app under 個人設定 → API連携, then sign in again.`;
    await markRow(row.id, problem);
    return { ok: false, error: problem };
  }
  const who = await fetchIdentity(exchanged.accessToken, doFetch);
  if (!who.ok) {
    await markRow(row.id, `Sign-in failed: ${who.error}`);
    return { ok: false, error: who.error };
  }

  const stored: MfExpenseStored = {
    client_id: pending.client_id,
    client_secret: pending.client_secret,
    access_token: exchanged.accessToken,
    refresh_token: exchanged.refreshToken,
    expires_in: exchanged.expiresIn,
    tokens_issued_at: Date.now(),
    scope: exchanged.scope || MF_EXPENSE_SCOPES.join(" "),
    member_name: who.memberName,
    office_name: who.officeName,
    office_count: who.officeCount,
  };
  const identity = mfExpenseIdentity(stored);
  const { error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .update({
      oauth_data_enc: encryptJson(stored),
      account_id: who.memberId,
      account_email: identity,
      connected_by_user_id: parsed.connectedBy,
      status: "active",
      error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true, identity };
}

type TokenResult =
  | { ok: true; accessToken: string; refreshToken: string; expiresIn: number; scope: string }
  | { ok: false; error: string; revoked: boolean };

async function tokenRequest(params: Record<string, string>, doFetch: FetchLike): Promise<TokenResult> {
  let res: Response;
  try {
    res = await doFetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams(params),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err), revoked: false };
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
    // fall through to the status check below
  }
  if (!res.ok || !json.access_token) {
    const reason = json.error_description || json.error || text.slice(0, 200) || `HTTP ${res.status}`;
    return {
      ok: false,
      error: `Cloud Expense refused: ${reason}`,
      // `invalid_grant`: the refresh token was revoked, rotated away or expired.
      // `invalid_client`: the app was deleted or its secret regenerated.
      revoked: json.error === "invalid_grant" || json.error === "invalid_client",
    };
  }
  if (!json.refresh_token) {
    return { ok: false, error: "Cloud Expense didn't return a refresh token. Try signing in again.", revoked: false };
  }
  return {
    ok: true,
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresIn: typeof json.expires_in === "number" && json.expires_in > 0 ? json.expires_in : 3600,
    scope: json.scope ?? "",
  };
}

type IdentityResult =
  | { ok: true; memberId: string | null; memberName: string | null; officeName: string | null; officeCount: number }
  | { ok: false; error: string };

/** Who signed in: their offices, and their member record in the first one. */
async function fetchIdentity(accessToken: string, doFetch: FetchLike): Promise<IdentityResult> {
  const headers = { authorization: `Bearer ${accessToken}`, accept: "application/json" };
  let offices: { id?: string; name?: string }[] = [];
  try {
    const res = await doFetch(`${API_BASE}/v1/offices`, { headers, signal: AbortSignal.timeout(10_000) });
    if (res.status === 401) return { ok: false, error: "Cloud Expense didn't accept the new sign-in (HTTP 401)" };
    if (res.ok) {
      const body = (await res.json().catch(() => null)) as { offices?: { id?: string; name?: string }[] } | null;
      offices = Array.isArray(body?.offices) ? body.offices : [];
    }
  } catch {
    // The identity line is a nicety; the tokens are what matter.
  }
  const first = offices.find((office) => typeof office.id === "string");
  let memberId: string | null = null;
  let memberName: string | null = null;
  if (first?.id) {
    try {
      const res = await doFetch(`${API_BASE}/v2/offices/${encodeURIComponent(first.id)}/me`, {
        headers,
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) {
        const me = (await res.json().catch(() => null)) as { id?: string; name?: string } | null;
        memberId = typeof me?.id === "string" ? me.id : null;
        memberName = me?.name?.trim() || null;
      }
    } catch {
      // same as above
    }
  }
  return {
    ok: true,
    memberId,
    memberName,
    officeName: first?.name?.trim() || null,
    officeCount: offices.length,
  };
}

// --- status / disconnect ---------------------------------------------------

export type MfExpenseStatus = MfExpenseConnectionView & {
  source: "agent" | null;
  /** What the person pastes as the app's Redirect URI in Cloud Expense. */
  redirectUri: string;
  /** The permissions to tick on the app. */
  scopes: readonly string[];
};

export async function getMfExpenseStatus(tenantId: string, agentId: string): Promise<MfExpenseStatus> {
  const row = await findAgentRow(tenantId, agentId);
  const view = mfExpenseConnectionView(
    row ? { status: row.status, error: row.error, stored: decryptStored(row.oauth_data_enc) } : null,
  );
  return {
    ...view,
    source: row ? "agent" : null,
    redirectUri: mfExpenseRedirectUri(),
    scopes: MF_EXPENSE_SCOPES,
  };
}

/**
 * Revoke the tokens at Cloud Expense (best effort — the app may already be
 * gone) and forget the row, keys included. Nothing is staged on the agent
 * computer: the runtime mints per call, so deleting the row stops the agent.
 */
export async function disconnectMfExpense(
  tenantId: string,
  agentId: string,
  fetchImpl: FetchLike = fetch,
): Promise<void> {
  const row = await findAgentRow(tenantId, agentId);
  if (row) {
    const stored = decryptStored(row.oauth_data_enc);
    if (stored.client_id && stored.client_secret) {
      for (const token of [stored.access_token, stored.refresh_token]) {
        if (!token) continue;
        await fetchImpl(REVOKE_URL, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_id: stored.client_id,
            client_secret: stored.client_secret,
            token,
          }),
          signal: AbortSignal.timeout(10_000),
        }).catch(() => null);
      }
    }
  }
  const { error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .delete()
    .eq("tenant_id", tenantId)
    .eq("provider", PROVIDER)
    .eq("agent_id", agentId);
  if (error) throw new Error(`Cloud Expense disconnect failed: ${error.message}`);
}

// --- mint ------------------------------------------------------------------

export type MintedMfExpenseToken =
  | {
      ok: true;
      accessToken: string;
      expiresAt: number;
      memberName: string | null;
      officeName: string | null;
    }
  | { ok: false; status: number; error: string };

const RECONNECT = "the Money Forward クラウド経費 connection needs to be signed in again";

function freshAccess(stored: Partial<MfExpenseStored>, now: number): { token: string; expiresAt: number } | null {
  if (!stored.access_token || !stored.tokens_issued_at || !stored.expires_in) return null;
  const expiresAt = stored.tokens_issued_at + stored.expires_in * 1000;
  return expiresAt > now + MF_EXPENSE_REFRESH_SKEW_MS ? { token: stored.access_token, expiresAt } : null;
}

export async function mintMfExpenseAccessToken(
  tenantId: string,
  agentId: string,
  fetchImpl: FetchLike = fetch,
): Promise<MintedMfExpenseToken> {
  const row = await findAgentRow(tenantId, agentId);
  if (!row) return { ok: false, status: 404, error: "this agent has no Money Forward クラウド経費 connection" };
  const stored = decryptStored(row.oauth_data_enc);
  if (row.status !== "active" || !stored.refresh_token) {
    return { ok: false, status: 409, error: row.error ?? RECONNECT };
  }
  if (!stored.client_id || !stored.client_secret) return { ok: false, status: 409, error: RECONNECT };

  const identity = { memberName: stored.member_name ?? null, officeName: stored.office_name ?? null };
  const fresh = freshAccess(stored, Date.now());
  if (fresh) return { ok: true, accessToken: fresh.token, expiresAt: fresh.expiresAt, ...identity };

  const refreshed = await tokenRequest(
    {
      grant_type: "refresh_token",
      refresh_token: stored.refresh_token,
      client_id: stored.client_id,
      client_secret: stored.client_secret,
    },
    fetchImpl,
  );
  if (!refreshed.ok) {
    if (refreshed.revoked) {
      // Refresh tokens rotate: a mint running alongside this one may have
      // just used it. If the row now holds a newer, live token, use that.
      const again = await findAgentRow(tenantId, agentId);
      const latest = again ? decryptStored(again.oauth_data_enc) : {};
      const raced = latest.refresh_token !== stored.refresh_token ? freshAccess(latest, Date.now()) : null;
      if (raced) return { ok: true, accessToken: raced.token, expiresAt: raced.expiresAt, ...identity };
      await markRow(
        row.id,
        "Cloud Expense no longer accepts this sign-in (it was revoked, the app was deleted, or its secret changed). Sign in again from the card.",
      );
      return { ok: false, status: 409, error: RECONNECT };
    }
    return { ok: false, status: 502, error: `Cloud Expense didn't renew the sign-in: ${refreshed.error}` };
  }
  const issuedAt = Date.now();
  await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .update({
      // `...stored` keeps an in-flight reconnect's nonce, so a refresh mid-popup
      // doesn't break that sign-in's callback.
      oauth_data_enc: encryptJson({
        ...stored,
        access_token: refreshed.accessToken,
        refresh_token: refreshed.refreshToken,
        expires_in: refreshed.expiresIn,
        tokens_issued_at: issuedAt,
        scope: refreshed.scope || stored.scope,
      } satisfies Partial<MfExpenseStored>),
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id);
  return {
    ok: true,
    accessToken: refreshed.accessToken,
    expiresAt: issuedAt + refreshed.expiresIn * 1000,
    ...identity,
  };
}
