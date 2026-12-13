import "server-only";

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { serverEnv } from "@/env";
import {
  LINKEDIN_SCOPES,
  linkedinConnectionView,
  linkedinScopeProblem,
  type LinkedinStoredToken,
} from "@/lib/connections/linkedin-token";
import { oauthCallbackUrl } from "@/lib/oauth/callback-url";
import { supabaseAdmin } from "@/lib/supabase/server";

import { decryptJson, encryptJson, requireSigningKey, type EncryptedEnvelope } from "./crypto";
import type { OAuthStart } from "@/lib/oauth/callback-rules";

/**
 * LinkedIn OAuth — control-plane half of the per-agent `linkedin` lane.
 *
 * One Agent OS LinkedIn developer app (LINKEDIN_OAUTH_CLIENT_ID / _SECRET)
 * with the two self-serve products, "Share on LinkedIn" and "Sign In with
 * LinkedIn using OpenID Connect": the agent posts AS the person who connects
 * (`w_member_social`), and `openid profile email` name them on the card.
 * Company Pages, analytics, comments and likes need LinkedIn's Community
 * Management API — a reviewed product on a separate app — so they are not
 * here (docs/plans/social-media-talents.md → LinkedIn).
 *
 * No refresh token: LinkedIn gives programmatic refresh tokens only to
 * approved Marketing Developer Platform partners. A self-serve access token
 * lasts 60 days; then the person reconnects (LinkedIn skips the consent
 * screen while they're still signed in and the old token is live). So the
 * envelope keeps the expiry, status reports it, and an expired token reads as
 * "needs reconnect" without a call to LinkedIn.
 *
 * The scope list is FIXED (`LINKEDIN_SCOPES`): LinkedIn invalidates every
 * token a member granted the app before when a different scope set is asked
 * for, so changing it would silently sign out every connected agent.
 *
 * Credential scoping (docs/plans/per-agent-auth.md): the connection belongs to
 * the AGENT — one `tenant_llm_oauth_creds` row keyed (tenant_id,
 * provider='linkedin', agent_id), `connected_by_user_id` recording who signed
 * in. No member-row era and no fallback: the token IS the person the agent
 * posts as. The token never leaves the control plane except through the
 * runtime mint (`/api/runtime/linkedin/token`), per call.
 *
 * The signed `state` carries the target so the callback runs with no session
 * — it works in a first-party top-level popup.
 */

const PROVIDER = "linkedin";

const LINKEDIN_AUTHORIZE_URL = "https://www.linkedin.com/oauth/v2/authorization";
const LINKEDIN_TOKEN_URL = "https://www.linkedin.com/oauth/v2/accessToken";
const LINKEDIN_USERINFO_URL = "https://api.linkedin.com/v2/userinfo";

export type LinkedinOauthClient = { clientId: string; clientSecret: string };

export function linkedinOauthClient(): LinkedinOauthClient | null {
  const env = serverEnv();
  return env.linkedinOauthClientId && env.linkedinOauthClientSecret
    ? { clientId: env.linkedinOauthClientId, clientSecret: env.linkedinOauthClientSecret }
    : null;
}

export function linkedinOauthConfigured(): boolean {
  return linkedinOauthClient() !== null;
}

function redirectUri(): string {
  return oauthCallbackUrl("/api/linkedin/oauth/callback");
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
export function peekLinkedinOAuthState(state: string): OAuthStart | null {
  const parsed = verifyState(state);
  if (!parsed) return null;
  return { provider: PROVIDER, tenantId: parsed.tenantId, agentId: parsed.agentId, starterUserId: parsed.connectedBy };
}

// --- storage ---------------------------------------------------------------

type StoredLinkedinState = Partial<LinkedinStoredToken> & { oauth_state?: string };

type CredsRow = {
  id: string;
  oauth_data_enc: EncryptedEnvelope | null;
  account_email: string | null;
  status: "pending" | "active" | "error" | null;
  error: string | null;
};

function decryptState(envelope: EncryptedEnvelope | null): StoredLinkedinState {
  if (!envelope) return {};
  try {
    return decryptJson<StoredLinkedinState>(envelope);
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
  if (error) throw new Error(`linkedin connection lookup failed: ${error.message}`);
  return data ?? null;
}

async function markRow(id: string, status: "error", error: string): Promise<void> {
  await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .update({ status, error: error.slice(0, 500), updated_at: new Date().toISOString() })
    .eq("id", id);
}

// --- start -----------------------------------------------------------------

export async function startLinkedinConnect(input: {
  tenantId: string;
  agentId: string;
  /** Who is signing in — the account the agent will post as, and the audit stamp. */
  connectedBy: string;
}): Promise<{ authUrl: string }> {
  const client = linkedinOauthClient();
  if (!client) {
    throw new Error(
      "LinkedIn isn't set up on this Agent OS deployment yet (LINKEDIN_OAUTH_CLIENT_ID / _SECRET are missing).",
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
    if (error) throw new Error(`linkedin connect start failed: ${error.message}`);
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
    if (error) throw new Error(`linkedin connect start failed: ${error.message}`);
  }

  const authUrl = new URL(LINKEDIN_AUTHORIZE_URL);
  authUrl.search = new URLSearchParams({
    response_type: "code",
    client_id: client.clientId,
    redirect_uri: redirectUri(),
    state,
    scope: LINKEDIN_SCOPES.join(" "),
  }).toString();
  return { authUrl: authUrl.toString() };
}

// --- callback --------------------------------------------------------------

export type LinkedinComplete = { ok: true; name: string | null } | { ok: false; error: string };

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export async function completeLinkedinOAuth(input: {
  code: string;
  state: string;
  fetchImpl?: FetchLike;
}): Promise<LinkedinComplete> {
  const doFetch = input.fetchImpl ?? fetch;
  const parsed = verifyState(input.state);
  if (!parsed) return { ok: false, error: "invalid or tampered state" };
  const row = await findAgentRow(parsed.tenantId, parsed.agentId);
  if (!row) return { ok: false, error: "connection was not started" };
  const pending = decryptState(row.oauth_data_enc);
  if (!pending.oauth_state || pending.oauth_state !== parsed.nonce) {
    return { ok: false, error: "state does not match a pending connection" };
  }
  const client = linkedinOauthClient();
  if (!client) return { ok: false, error: "LinkedIn isn't set up on this Agent OS deployment" };

  const exchanged = await exchangeCode(input.code, client, doFetch);
  if (!exchanged.ok) {
    await markRow(row.id, "error", `Sign-in failed: ${exchanged.error}`);
    return { ok: false, error: exchanged.error };
  }
  const scopeProblem = linkedinScopeProblem(exchanged.scope);
  if (scopeProblem) {
    await markRow(row.id, "error", scopeProblem);
    return { ok: false, error: scopeProblem };
  }
  const member = await fetchUserinfo(exchanged.accessToken, doFetch);
  if (!member.ok) {
    await markRow(row.id, "error", `Sign-in failed: ${member.error}`);
    return { ok: false, error: member.error };
  }

  const token: LinkedinStoredToken = {
    access_token: exchanged.accessToken,
    expires_at: Date.now() + exchanged.expiresIn * 1000,
    scope: exchanged.scope,
    sub: member.sub,
    name: member.name,
    email: member.email,
    client_id: client.clientId,
  };
  const { error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .update({
      oauth_data_enc: encryptJson(token),
      account_id: member.sub,
      account_email: member.email,
      connected_by_user_id: parsed.connectedBy,
      status: "active",
      error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true, name: member.name };
}

type ExchangeResult =
  | { ok: true; accessToken: string; expiresIn: number; scope: string }
  | { ok: false; error: string };

async function exchangeCode(
  code: string,
  client: LinkedinOauthClient,
  doFetch: FetchLike,
): Promise<ExchangeResult> {
  let res: Response;
  try {
    res = await doFetch(LINKEDIN_TOKEN_URL, {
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
    return { ok: false, error: `LinkedIn refused the sign-in: ${reason}` };
  }
  return {
    ok: true,
    accessToken: json.access_token,
    // LinkedIn issues every token for 60 days (expires_in 5184000).
    expiresIn: typeof json.expires_in === "number" && json.expires_in > 0 ? json.expires_in : 5_184_000,
    scope: json.scope ?? "",
  };
}

type UserinfoResult =
  | { ok: true; sub: string; name: string | null; email: string | null }
  | { ok: false; error: string };

async function fetchUserinfo(accessToken: string, doFetch: FetchLike): Promise<UserinfoResult> {
  try {
    const res = await doFetch(LINKEDIN_USERINFO_URL, {
      headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { ok: false, error: `LinkedIn didn't say who signed in (HTTP ${res.status})` };
    const body = (await res.json()) as { sub?: string; name?: string; email?: string };
    if (!body.sub) return { ok: false, error: "LinkedIn didn't say who signed in" };
    return {
      ok: true,
      sub: body.sub,
      name: body.name?.trim() || null,
      email: body.email?.trim() || null,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// --- status / disconnect ---------------------------------------------------

export type LinkedinStatus = {
  status: "disconnected" | "pending" | "active" | "error";
  /** "Name · email", the identity the card shows. */
  accountEmail: string | null;
  error: string | null;
  source: "agent" | null;
  /** When the token stops working (ISO); null when not connected. */
  expiresAt: string | null;
};

export async function getLinkedinStatus(tenantId: string, agentId: string): Promise<LinkedinStatus> {
  const row = await findAgentRow(tenantId, agentId);
  if (!row) return { status: "disconnected", accountEmail: null, error: null, source: null, expiresAt: null };
  const view = linkedinConnectionView(
    { status: row.status, error: row.error, token: decryptState(row.oauth_data_enc) },
    Date.now(),
  );
  return { ...view, source: "agent" };
}

/**
 * Forget the agent's token. Nothing is staged on the agent computer (the
 * runtime mints per call), so deleting the row is the whole revoke on our
 * side; the person can also remove the app at
 * linkedin.com/psettings/permitted-services.
 */
export async function disconnectLinkedin(tenantId: string, agentId: string): Promise<void> {
  const { error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .delete()
    .eq("tenant_id", tenantId)
    .eq("provider", PROVIDER)
    .eq("agent_id", agentId);
  if (error) throw new Error(`linkedin disconnect failed: ${error.message}`);
}

// --- mint ------------------------------------------------------------------

export type MintedLinkedinToken =
  | {
      ok: true;
      accessToken: string;
      expiresAt: number;
      /** `urn:li:person:<sub>` — the post author. App-scoped: valid only with this app. */
      personUrn: string;
      name: string | null;
      email: string | null;
    }
  | { ok: false; status: number; error: string };

export async function mintLinkedinAccessToken(
  tenantId: string,
  agentId: string,
): Promise<MintedLinkedinToken> {
  const row = await findAgentRow(tenantId, agentId);
  if (!row) return { ok: false, status: 404, error: "this agent has no LinkedIn connection" };
  const token = decryptState(row.oauth_data_enc);
  const view = linkedinConnectionView({ status: row.status, error: row.error, token }, Date.now());
  if (view.status !== "active" || !token.access_token || !token.sub || !token.expires_at) {
    if (row.status === "active" && view.status === "error" && view.error) {
      // Expired: record it so the checklist turns amber without a probe.
      await markRow(row.id, "error", view.error);
    }
    return {
      ok: false,
      status: 409,
      error: view.error ?? "the LinkedIn connection needs to be reconnected",
    };
  }
  return {
    ok: true,
    accessToken: token.access_token,
    expiresAt: token.expires_at,
    personUrn: `urn:li:person:${token.sub}`,
    name: token.name ?? null,
    email: token.email ?? null,
  };
}
