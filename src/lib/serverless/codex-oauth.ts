import "server-only";

import { createHash, randomBytes } from "node:crypto";

import { workspaceOwnerUserId } from "@/lib/agents/ownership";
import { codexCliAccessToken, codexCliAccount, type CodexCliAccount } from "@/lib/local/codex-cli";
import { isLocalEdition } from "@/lib/local-edition";
import { supabaseAdmin } from "@/lib/supabase/server";

import { CODEX_REDIRECT_URI } from "./codex-callback";
import {
  codexOnThisComputerAdvice,
  codexOnThisComputerStatus,
  codexTokenSource,
  type CodexTokenUse,
} from "./codex-token-source";
import { decryptJson, encryptJson, type EncryptedEnvelope } from "./crypto";

/**
 * BYO ChatGPT/Codex subscription auth (control-plane half).
 *
 * A tenant powers agents with their own ChatGPT subscription instead of an
 * OpenAI API key. OpenAI's Codex OAuth client only allows a loopback redirect
 * (`http://localhost:1455`), so the consent can't land on our domain. Instead
 * of running a local listener, we use the manual paste-code flow the Codex
 * ecosystem itself uses (opencode, OpenClaw): the user opens the sign-in URL,
 * approves, and pastes back the `…?code=…` URL their browser lands on (an
 * unreachable localhost page). Everything happens inside the authenticated web
 * session, so no pairing code is needed.
 *
 * Token split mirrors the MCP OAuth lane: the refresh token is stored encrypted
 * on the control plane; runtime/serverless pull short-lived access tokens. The
 * endpoint and request contract are OpenAI's undocumented Codex backend and can
 * change without notice; callers should degrade gracefully.
 */

const PROVIDER = "codex";

// OpenAI Codex OAuth — the same public client the Codex CLI uses.
const OPENAI_ISSUER = "https://auth.openai.com";
const OPENAI_AUTHORIZE_URL = `${OPENAI_ISSUER}/oauth/authorize`;
const OPENAI_TOKEN_URL = `${OPENAI_ISSUER}/oauth/token`;
const CODEX_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
// Loopback redirect the Codex client permits — see `./codex-callback.ts`,
// which owns the constant. We never run a listener there; the user copies the
// URL off the (unreachable) localhost page and pastes it into the connect
// card, and `/auth/callback` catches host-swapped hits so they don't burn the
// code on a Supabase exchange.
const SCOPE = "openid profile email offline_access";

/** Refresh the access token this far ahead of its expiry. */
const REFRESH_SKEW_MS = 120_000;

function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

function decodeJwt(token: string): Record<string, unknown> | null {
  try {
    return JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

type CredsRow = {
  id: string;
  tenant_id: string;
  oauth_data_enc: EncryptedEnvelope | null;
  account_id: string | null;
  account_email: string | null;
  plan_type: string | null;
  status: "pending" | "active" | "error" | null;
  error: string | null;
};

type StoredCodexState = {
  // Final credentials (status='active').
  refresh_token?: string;
  access_token?: string;
  expires_in?: number;
  tokens_issued_at?: number;
  // In-flight consent (status='pending').
  code_verifier?: string;
  oauth_state?: string;
  /**
   * Local edition only: the connection is the Codex CLI's own sign-in on the
   * same machine. Nothing else is stored; tokens are read from the CLI when
   * needed (src/lib/local/codex-cli.ts).
   */
  source?: "codex-cli";
};

function decryptState(envelope: EncryptedEnvelope | null): StoredCodexState {
  if (!envelope) return {};
  try {
    return decryptJson<StoredCodexState>(envelope);
  } catch {
    // Wrong key / corrupted envelope: treat as empty so a reconnect can heal.
    return {};
  }
}

// --- start ----------------------------------------------------------------

export type CodexConnectStart = { authUrl: string };

/**
 * Begin (or restart) a connection: mint PKCE + state, stash them in the row's
 * encrypted envelope, and return the ChatGPT sign-in URL to open. The user
 * approves, then pastes the resulting code back via `submitCodexCode`.
 */
export async function startCodexConnect(input: { tenantId: string }): Promise<CodexConnectStart> {
  const { verifier, challenge } = pkce();
  const state = randomBytes(16).toString("base64url");
  // codex is a workspace-level subscription (one per tenant). Phase 4b widened
  // tenant_llm_oauth_creds' uniqueness to include owner_user_id, so this upsert
  // must stamp a deterministic owner — the workspace owner — to keep codex
  // effectively per-tenant and let onConflict target the single backfilled row.
  const ownerUserId = await workspaceOwnerUserId(input.tenantId);

  const authUrl = new URL(OPENAI_AUTHORIZE_URL);
  authUrl.search = new URLSearchParams({
    response_type: "code",
    client_id: CODEX_CLIENT_ID,
    redirect_uri: CODEX_REDIRECT_URI,
    scope: SCOPE,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    id_token_add_organizations: "true",
    codex_cli_simplified_flow: "true",
  }).toString();

  const { error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .upsert(
      {
        tenant_id: input.tenantId,
        owner_user_id: ownerUserId,
        provider: PROVIDER,
        oauth_data_enc: encryptJson({ code_verifier: verifier, oauth_state: state }),
        status: "pending",
        error: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "tenant_id,provider,owner_user_id" },
    );
  if (error) throw new Error(`codex connect start failed: ${error.message}`);

  return { authUrl: authUrl.toString() };
}

// --- submit (user pastes the redirect code; all within the authed session) ---

export type CodexSubmit = { ok: true } | { ok: false; status: number; error: string };

/** Pull `code` (and `state`) out of a pasted full redirect URL, query, or bare code. */
function parsePasted(pasted: string): { code: string | null; state: string | null } {
  const s = pasted.trim();
  if (!s) return { code: null, state: null };
  try {
    const u = new URL(s);
    if (u.searchParams.get("code")) {
      return { code: u.searchParams.get("code"), state: u.searchParams.get("state") };
    }
  } catch {
    /* not a full URL */
  }
  if (s.includes("code=")) {
    const q = new URLSearchParams(s.startsWith("?") ? s.slice(1) : s);
    if (q.get("code")) return { code: q.get("code"), state: q.get("state") };
  }
  // Bare code (no state to validate).
  return { code: s, state: null };
}

export async function submitCodexCode(input: {
  tenantId: string;
  pasted: string;
}): Promise<CodexSubmit> {
  const admin = supabaseAdmin();
  const { data: row } = await admin
    .from("tenant_llm_oauth_creds")
    .select("id, oauth_data_enc, status")
    .eq("tenant_id", input.tenantId)
    .eq("provider", PROVIDER)
    .maybeSingle<Pick<CredsRow, "id" | "oauth_data_enc" | "status">>();
  if (!row) return { ok: false, status: 404, error: "Start the connection first." };

  const pending = decryptState(row.oauth_data_enc);
  if (!pending.code_verifier) {
    return {
      ok: false,
      status: 409,
      error: "This connection wasn't started or already completed — click Connect again.",
    };
  }

  const { code, state } = parsePasted(input.pasted);
  if (!code) {
    return {
      ok: false,
      status: 400,
      error: "No authorization code found. Paste the full URL you were redirected to.",
    };
  }
  if (pending.oauth_state && state && state !== pending.oauth_state) {
    return { ok: false, status: 400, error: "State mismatch — start the connection again." };
  }

  const exchanged = await exchangeCode(code, pending.code_verifier);
  if (!exchanged.ok) {
    await admin
      .from("tenant_llm_oauth_creds")
      .update({
        status: "error",
        error: `Sign-in exchange failed: ${exchanged.error.slice(0, 300)}`,
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id);
    return { ok: false, status: 502, error: exchanged.error };
  }

  const { error } = await admin
    .from("tenant_llm_oauth_creds")
    .update({
      oauth_data_enc: encryptJson({
        refresh_token: exchanged.refreshToken,
        access_token: exchanged.accessToken,
        expires_in: exchanged.expiresIn,
        tokens_issued_at: Date.now(),
      }),
      account_id: exchanged.accountId,
      account_email: exchanged.email ?? null,
      plan_type: exchanged.planType ?? null,
      status: "active",
      error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id);
  if (error) return { ok: false, status: 500, error: error.message };

  return { ok: true };
}

type ExchangeResult =
  | {
      ok: true;
      accessToken: string;
      refreshToken: string;
      expiresIn?: number;
      accountId: string;
      email?: string;
      planType?: string;
    }
  | { ok: false; error: string };

async function exchangeCode(code: string, verifier: string): Promise<ExchangeResult> {
  let res: Response;
  try {
    res = await fetch(OPENAI_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: CODEX_REDIRECT_URI,
        client_id: CODEX_CLIENT_ID,
        code_verifier: verifier,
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
    return { ok: false, error: "token response missing access or refresh token" };
  }

  const claims = decodeJwt(json.access_token) ?? {};
  const auth = (claims["https://api.openai.com/auth"] as Record<string, unknown>) ?? {};
  const profile = (claims["https://api.openai.com/profile"] as Record<string, unknown>) ?? {};
  const accountId =
    (auth.chatgpt_account_id as string) ?? (auth.chatgpt_user_id as string) ?? null;
  if (!accountId) return { ok: false, error: "could not resolve ChatGPT account id from token" };

  return {
    ok: true,
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresIn: json.expires_in,
    accountId,
    email: typeof profile.email === "string" ? profile.email : undefined,
    planType: typeof auth.chatgpt_plan_type === "string" ? auth.chatgpt_plan_type : undefined,
  };
}

// --- use the Codex CLI's sign-in (local edition) ----------------------------

/** Why the Codex on this computer has no ChatGPT plan to offer, in one line for a person. */
function codexCliProblem(account: Extract<CodexCliAccount, { available: false }>): string {
  const why: Record<typeof account.reason, string> = {
    "not-local": "not available here",
    "not-installed": "Codex is not installed on this computer.",
    "signed-out": "Codex on this computer is signed out. Run `codex login` in a terminal, then try again.",
    "not-chatgpt": "Codex on this computer is signed in with an API key, not a ChatGPT plan.",
    error: `Codex did not answer: ${account.detail ?? "unknown error"}`,
  };
  return why[account.reason];
}

/**
 * Local edition: connect by using the sign-in the Codex CLI already has on this
 * machine, so there is nothing to approve or paste. The row records who is
 * signed in and that the CLI is the source; it holds no token.
 */
export async function connectCodexFromCli(input: { tenantId: string }): Promise<CodexSubmit> {
  if (!isLocalEdition()) return { ok: false, status: 404, error: "not available here" };
  const account = await codexCliAccount();
  if (!account.available) return { ok: false, status: 409, error: codexCliProblem(account) };
  // Prove a token can be read before saying it is connected.
  const token = await codexCliAccessToken();
  if (!token.ok) return { ok: false, status: 409, error: token.error };

  const ownerUserId = await workspaceOwnerUserId(input.tenantId);
  const { error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .upsert(
      {
        tenant_id: input.tenantId,
        owner_user_id: ownerUserId,
        provider: PROVIDER,
        oauth_data_enc: encryptJson({ source: "codex-cli" } satisfies StoredCodexState),
        account_id: token.accountId,
        account_email: account.email,
        plan_type: account.planType,
        status: "active",
        error: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "tenant_id,provider,owner_user_id" },
    );
  if (error) return { ok: false, status: 500, error: `could not save the connection: ${error.message}` };
  return { ok: true };
}

// --- status / disconnect --------------------------------------------------

export type CodexStatus = {
  status: "disconnected" | "pending" | "active" | "error";
  accountEmail: string | null;
  planType: string | null;
  error: string | null;
};

export async function getCodexStatus(tenantId: string): Promise<CodexStatus> {
  const { data } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .select("status, account_email, plan_type, error")
    .eq("tenant_id", tenantId)
    .eq("provider", PROVIDER)
    .maybeSingle<Pick<CredsRow, "status" | "account_email" | "plan_type" | "error">>();
  if (!data) {
    return { status: "disconnected", accountEmail: null, planType: null, error: null };
  }
  return {
    status: (data.status ?? "disconnected") as CodexStatus["status"],
    accountEmail: data.account_email,
    planType: data.plan_type,
    error: data.error,
  };
}

export type CodexHealth = CodexStatus & {
  /** True when the check proved (or freshly disproved) a usable token. */
  checked: boolean;
  /** Set when OpenAI couldn't be reached, so `status` may be stale. */
  checkError: string | null;
};

/**
 * Live health check behind the keychain page: prove the stored grant can
 * still mint a usable access token instead of trusting the row's `status` —
 * an expired subscription otherwise keeps reading "Connected" until the next
 * agent run dies on it. Runs the exact lane runs use (`mintCodexAccessToken`),
 * so a dead refresh token flips the row to `error` right here; a transient
 * OpenAI failure leaves the row alone and surfaces as `checkError` so the UI
 * can say "couldn't verify" rather than "broken".
 */
export async function checkCodexConnection(tenantId: string): Promise<CodexHealth> {
  const before = await getCodexStatus(tenantId);
  // Nothing live to prove unless the row claims a working connection.
  if (before.status !== "active") return { ...before, checked: true, checkError: null };

  const minted = await mintCodexAccessToken(tenantId);
  if (minted.ok) return { ...before, checked: true, checkError: null };

  // A failed mint may have just flipped the row — re-read for its error text.
  const after = await getCodexStatus(tenantId);
  if (after.status !== "active") return { ...after, checked: true, checkError: null };
  return { ...after, checked: false, checkError: minted.error };
}

export async function disconnectCodex(tenantId: string): Promise<void> {
  const { error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .delete()
    .eq("tenant_id", tenantId)
    .eq("provider", PROVIDER);
  if (error) throw new Error(`codex disconnect failed: ${error.message}`);
}

// --- mint (runtime/serverless pull a short-lived access token) -------------

export type MintedCodexToken =
  | { ok: true; accessToken: string; accountId: string | null; expiresAt: number | null }
  /** `advice` is for the coding agent that asked: what to tell the person. */
  | { ok: false; status: number; error: string; advice?: string };

/**
 * Local edition: a token for the `codex` CLI from the Codex signed in on this
 * computer, with no connection row. The CLI stays the owner of the sign-in
 * (`@/lib/local/codex-cli`); a failure says what the person can do about it.
 */
async function mintFromCodexOnThisComputer(knownAccountId: string | null = null): Promise<MintedCodexToken> {
  const fromCli = await codexCliAccessToken();
  if (fromCli.ok) {
    return {
      ok: true,
      accessToken: fromCli.accessToken,
      accountId: fromCli.accountId ?? knownAccountId,
      expiresAt: fromCli.expiresAt,
    };
  }
  // No token: ask the CLI why, so the agent can tell the person the right thing.
  const account = await codexCliAccount();
  if (account.available) {
    // Signed in to a plan, and still no token: the renewal failed.
    return { ok: false, status: 409, error: fromCli.error, advice: codexOnThisComputerAdvice("error", fromCli.error) };
  }
  const problem = account.reason === "not-local" ? "not-installed" : account.reason;
  return {
    ok: false,
    status: codexOnThisComputerStatus(problem),
    // The token read only knows "no token"; the account read knows why.
    error: codexCliProblem(account),
    advice: codexOnThisComputerAdvice(problem, account.detail),
  };
}

/**
 * Hand out a fresh access token for the tenant's Codex subscription, refreshing
 * against OpenAI when the stored token is within the skew window. A failed
 * refresh flags the row `error` so the UI prompts a reconnect.
 *
 * `use` says who asks: a `codex/*` model (the default) or the `codex` CLI a
 * coding agent runs. They differ only in the Mac app with no connection.
 */
export async function mintCodexAccessToken(
  tenantId: string,
  options?: { use?: CodexTokenUse },
): Promise<MintedCodexToken> {
  const admin = supabaseAdmin();
  const { data: row } = await admin
    .from("tenant_llm_oauth_creds")
    .select("id, oauth_data_enc, account_id, status")
    .eq("tenant_id", tenantId)
    .eq("provider", PROVIDER)
    .maybeSingle<Pick<CredsRow, "id" | "oauth_data_enc" | "account_id" | "status">>();
  const source = codexTokenSource({
    use: options?.use ?? "model",
    localEdition: isLocalEdition(),
    connection: !row ? "none" : row.status === "active" ? "active" : "inactive",
  });
  // The `codex` CLI in the Mac app, with the plan switch off: see `./codex-token-source`.
  if (source === "this-computer") return mintFromCodexOnThisComputer();
  if (source === "none" || !row) return { ok: false, status: 404, error: "no Codex subscription connected" };
  if (source === "reconnect") {
    return { ok: false, status: 409, error: "this Codex subscription needs to be reconnected" };
  }

  const tokens = decryptState(row.oauth_data_enc);
  if (tokens.source === "codex-cli") {
    // The Codex CLI on this machine owns the sign-in and renews it; read from it.
    // A coding agent that asked also hears what the person can do when it fails.
    if (options?.use === "codex-cli") return mintFromCodexOnThisComputer(row.account_id);
    const fromCli = await codexCliAccessToken();
    if (!fromCli.ok) return { ok: false, status: 409, error: fromCli.error };
    return {
      ok: true,
      accessToken: fromCli.accessToken,
      accountId: fromCli.accountId ?? row.account_id,
      expiresAt: fromCli.expiresAt,
    };
  }
  if (!tokens.refresh_token) {
    return { ok: false, status: 409, error: "this Codex subscription needs to be reconnected" };
  }

  const issuedAt = tokens.tokens_issued_at ?? 0;
  let expiresAt = tokens.expires_in && issuedAt ? issuedAt + tokens.expires_in * 1000 : null;
  let accessToken = tokens.access_token ?? null;

  const needsRefresh =
    !accessToken || expiresAt === null || expiresAt < Date.now() + REFRESH_SKEW_MS;
  if (needsRefresh) {
    const refreshed = await refreshCodexTokens(tokens.refresh_token);
    if (!refreshed.ok) {
      if (refreshed.transient) {
        // Leave the row `active`: the stored grant is probably still good, and
        // flipping to `error` would demand a manual reconnect over a blip.
        return {
          ok: false,
          status: 503,
          error: `ChatGPT token refresh unavailable: ${refreshed.error.slice(0, 300)}`,
        };
      }
      await admin
        .from("tenant_llm_oauth_creds")
        .update({
          status: "error",
          error: `Token refresh failed: ${refreshed.error.slice(0, 400)}`,
          updated_at: new Date().toISOString(),
        })
        .eq("id", row.id);
      return { ok: false, status: 409, error: "this Codex subscription needs to be reconnected" };
    }

    await admin
      .from("tenant_llm_oauth_creds")
      .update({
        oauth_data_enc: encryptJson({
          // OpenAI rotates refresh tokens; fall back to the prior one if absent.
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
    return { ok: false, status: 409, error: "this Codex subscription needs to be reconnected" };
  }
  return { ok: true, accessToken, accountId: row.account_id, expiresAt };
}

type RefreshResult =
  | { ok: true; accessToken: string; refreshToken?: string; expiresIn?: number }
  // `transient` separates "OpenAI rejected the grant" (dead — reconnect) from
  // "OpenAI was unreachable or briefly failing" (the grant is probably fine).
  | { ok: false; error: string; transient: boolean };

async function refreshCodexTokens(refreshToken: string): Promise<RefreshResult> {
  let res: Response;
  try {
    res = await fetch(OPENAI_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: CODEX_CLIENT_ID,
        refresh_token: refreshToken,
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      transient: true,
    };
  }
  const text = await res.text();
  if (!res.ok) {
    // 400/401/403 mean the refresh token itself was rejected; anything else
    // (429, 5xx) is the auth server having a moment.
    const rejected = res.status === 400 || res.status === 401 || res.status === 403;
    return { ok: false, error: `${res.status} ${text.slice(0, 300)}`, transient: !rejected };
  }
  try {
    const json = JSON.parse(text) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!json.access_token) {
      return { ok: false, error: "refresh response had no access_token", transient: true };
    }
    return {
      ok: true,
      accessToken: json.access_token,
      refreshToken: json.refresh_token,
      expiresIn: json.expires_in,
    };
  } catch {
    return { ok: false, error: "refresh response was not JSON", transient: true };
  }
}
