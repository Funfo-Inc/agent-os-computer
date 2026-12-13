import "server-only";

import { isGithubRepository, type RepositoryCursor, type RepositoryList } from "@/lib/chat/coding-repository";

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { serverEnv } from "@/env";
import { isCurrentMember } from "@/lib/agents/ownership";
import {
  GITHUB_SCOPE_SETS,
  isSelectedRepositoriesPreset,
  type GithubScopeSet,
} from "@/lib/connections/github-scope";
import { oauthCallbackUrl } from "@/lib/oauth/callback-url";
import { supabaseAdmin } from "@/lib/supabase/server";

import { decryptJson, encryptJson, requireSigningKey, type EncryptedEnvelope } from "./crypto";
import type { OAuthStart } from "@/lib/oauth/callback-rules";

export type { GithubScopeSet };

/**
 * GitHub (github) OAuth — control-plane half.
 *
 * Mirrors gws-oauth.ts (which mirrors gbp/freee): a standard authorization-code
 * flow with platform-level GitHub clients. The credential is stored encrypted
 * on the control plane; the runtime pulls an access token from
 * /api/runtime/github/token and the `github_pull_token` tool writes it into the
 * agent's own `gh` config home. A refresh token, when GitHub issues one, never
 * reaches the runtime.
 *
 * ONE flow, up to THREE apps, chosen by the consent PRESET
 * (src/lib/connections/github-scope.ts):
 *   - `repo` rides the classic **OAuth App** (`GITHUB_OAUTH_CLIENT_*`): a
 *     NON-EXPIRING `access_token`, no refresh token, and the account's full
 *     repository access — the mint just replays the stored token;
 *   - `read` rides a read-only **GitHub App** (`GITHUB_APP_CLIENT_*` +
 *     `GITHUB_APP_SLUG`): ~8h user tokens plus a rotating refresh token, capped
 *     at the app's read-only permissions and reaching only the repositories the
 *     app is installed on. GitHub Apps ignore the OAuth `scope` parameter — the
 *     permission set lives in the app registration, which is exactly what makes
 *     this a real read-only connection (no OAuth scope can express one:
 *     `public_repo` is read/WRITE on public repos and nothing on private ones);
 *   - `write` rides a second **GitHub App** (`GITHUB_WRITE_APP_CLIENT_*` +
 *     `GITHUB_WRITE_APP_SLUG`) with the same token shape and install leg, whose
 *     permissions include writing code, issues and pull requests: it pushes to
 *     the repositories picked on GitHub and to nothing else.
 * GitHub serves all three from the same OAuth endpoints; the stored envelope
 * records which app issued its tokens so a refresh uses the matching secret.
 * Any app may be unset — the card offers only the presets whose app is
 * configured.
 *
 * The GitHub App presets (`read`, `write`) have one extra leg: a GitHub-App
 * user token reaches nothing until the app is INSTALLED on the account with
 * repositories selected. The callback checks the token's installations and,
 * when there are none, bounces
 * the same popup on to the app's install screen (GitHub's own "only select
 * repositories" picker), which returns to this callback carrying the install
 * state. An account that already installed the app skips that leg. Selection
 * is per GitHub account, not per agent: two agents connected to the same
 * account share it, and it is edited from the account's GitHub application
 * settings (`manageUrl` on the status).
 *
 * Credential scoping (docs/plans/per-agent-auth.md): connections belong to the
 * AGENT — rows keyed (tenant_id, provider='github', agent_id), with
 * `connected_by_user_id` recording who performed the OAuth dance (audit only).
 * The member-keyed shape (agent_id NULL, owner_user_id set) exists only for
 * parity with the shared dual-read helpers; github has no per-member era, so
 * in practice every row is an agent row.
 *
 * The signed `state` carries the target scope so the callback runs with no
 * session — it works in a first-party top-level popup.
 */

const PROVIDER = "github";

const GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
const GITHUB_API_URL = "https://api.github.com";

/**
 * The classic OAuth App's consent — the `repo` preset. Full repository
 * read/write (`repo` covers private repos, issues, PRs and statuses), org/team
 * read so it can resolve reviewers and org repos, `workflow` so it can touch
 * `.github/workflows` files in a PR (without it, ANY push whose diff includes a
 * workflow file is rejected outright — the papercut is worth one
 * explicitly-named scope), `gist`, and the identity scopes used to label
 * commits. The `read` preset sends no scope string at all: its GitHub App
 * ignores one, and its permissions are whatever the app registration says.
 */
const OAUTH_APP_SCOPE = ["repo", "read:org", "workflow", "gist", "read:user", "user:email"].join(
  " ",
);

const REFRESH_SKEW_MS = 120_000;
/** How long a "no repositories yet" verdict stands before a status read asks GitHub again. */
const INSTALL_RECHECK_MS = 60_000;
/** Installations / repositories listed per connection — a display summary, not an ACL. */
const MAX_INSTALLATIONS = 10;
const MAX_REPOSITORIES = 200;

/**
 * Which app issued a row's tokens, stored on the row. `github-app` is the
 * READ-ONLY app (the value predates the second GitHub App and is on stored
 * rows, so it keeps its name); `github-app-write` is the read & write one.
 */
type GithubClientKind = "oauth-app" | "github-app" | "github-app-write";
type GithubClient = { kind: GithubClientKind; id: string; secret: string };

const CLIENT_KIND_FOR_PRESET: Record<GithubScopeSet, GithubClientKind> = {
  repo: "oauth-app",
  read: "github-app",
  write: "github-app-write",
};

/** A GitHub App (either one): tokens expire, and reach only installed repositories. */
function isGithubAppKind(kind: GithubClientKind | undefined): boolean {
  return kind === "github-app" || kind === "github-app-write";
}

/** Client id, secret and install-screen slug of one GitHub App, when all three are set. */
function githubAppSettings(
  kind: GithubClientKind,
): { id: string; secret: string; slug: string } | null {
  const env = serverEnv();
  const [id, secret, slug] =
    kind === "github-app-write"
      ? [env.githubWriteAppClientId, env.githubWriteAppClientSecret, env.githubWriteAppSlug]
      : kind === "github-app"
        ? [env.githubAppClientId, env.githubAppClientSecret, env.githubAppSlug]
        : [];
  return id && secret && slug ? { id, secret, slug } : null;
}

function clientOfKind(kind: GithubClientKind): GithubClient | null {
  const env = serverEnv();
  if (isGithubAppKind(kind)) {
    // The slug is part of being configured: without it there is no install
    // screen to send a first-time account to, so the preset would only work
    // for accounts that installed the app some other way.
    const app = githubAppSettings(kind);
    return app ? { kind, id: app.id, secret: app.secret } : null;
  }
  return env.githubOauthClientId && env.githubOauthClientSecret
    ? { kind, id: env.githubOauthClientId, secret: env.githubOauthClientSecret }
    : null;
}

function clientForPreset(preset: GithubScopeSet): GithubClient | null {
  return clientOfKind(CLIENT_KIND_FOR_PRESET[preset]);
}

/** Presets the platform can serve right now — one per registered app. */
export function availableGithubScopeSets(): GithubScopeSet[] {
  return GITHUB_SCOPE_SETS.filter((preset) => clientForPreset(preset) !== null);
}

export function githubOauthConfigured(): boolean {
  return availableGithubScopeSets().length > 0;
}

/** GitHub's install screen for one of our GitHub Apps — its repository picker. */
function installScreenUrl(kind: GithubClientKind): string | null {
  const slug = githubAppSettings(kind)?.slug;
  return slug ? `https://github.com/apps/${encodeURIComponent(slug)}/installations/new` : null;
}

function redirectUri(): string {
  return oauthCallbackUrl("/api/github/oauth/callback");
}
function stateSecret(): string {
  return requireSigningKey();
}

// --- signed state ----------------------------------------------------------
//
// Two payload shapes (all segments are UUIDs or base64url, so `.` is safe):
//   member (parity): `tenantId.ownerUserId.nonce`
//   agent:           `agent.tenantId.agentId.connectedBy.nonce`
//
// The same shapes carry both legs of a GitHub App connect — the consent leg and
// the install leg — told apart by which stored nonce the payload's nonce
// matches (`oauth_state` vs `install_state`).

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

/** Re-sign a verified state with a fresh nonce — the install leg's return ticket. */
function resignState(parsed: ParsedState, nonce: string): string {
  return parsed.kind === "agent"
    ? signAgentState(parsed.tenantId, parsed.agentId, parsed.connectedBy, nonce)
    : signMemberState(parsed.tenantId, parsed.ownerUserId, nonce);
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
export function peekGithubOAuthState(state: string): OAuthStart | null {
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
  if (!ownerUserId) throw new Error("github: connecting a person's own account needs that person");
  return ownerUserId;
}

/**
 * Which credential row an operation targets (docs/plans/per-agent-auth.md):
 * `agentId` is the per-agent connection and WINS when its row exists;
 * `ownerUserId` keys the member-shaped fallback row: that person's own, and
 * null means none.
 */
export type GithubCredentialScope = {
  agentId?: string | null;
  ownerUserId?: string | null;
};

export type GithubCredentialSource = "agent" | "member";

/**
 * Dual-read row resolution: the agent's own row first, then the member row.
 * Returns null when neither exists. `select` must include whatever fields the
 * caller reads — the cast is on the caller's Pick type.
 */
async function findCredsRow<Fields>(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  scope: GithubCredentialScope,
  select: string,
): Promise<{ row: Fields; source: GithubCredentialSource } | null> {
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

/** One installation of a GitHub App of ours that the connected account can reach. */
type StoredInstallation = {
  id: number;
  /** The GitHub account (user or organization) the app is installed on. */
  account: string;
  /** GitHub's settings page for this installation — where repositories are edited. */
  html_url: string | null;
  repository_selection: "all" | "selected";
  /** Full names, capped at MAX_REPOSITORIES across installations. */
  repositories: string[];
  repository_count: number;
};

type StoredGithubState = {
  /** Present only for a GitHub App with expiring user tokens. */
  refresh_token?: string;
  access_token?: string;
  /** Absent for a classic OAuth App token, which never expires. */
  expires_in?: number;
  tokens_issued_at?: number;
  /** The connected account, resolved once at callback and replayed on mint. */
  login?: string;
  user_id?: number;
  /** Nonce of the consent leg in flight (pending rows). */
  oauth_state?: string;
  /** Nonce of the install leg in flight (active GitHub App rows). */
  install_state?: string;
  /**
   * Which app issued the tokens — a refresh must use the matching secret.
   * Absent on rows from before the second app existed: the classic client.
   */
  client?: GithubClientKind;
  /** The consent preset the row was connected with (absent ⇒ `repo`). */
  preset?: GithubScopeSet;
  /**
   * GitHub App rows: the app's installations this account can reach, refreshed
   * on every callback leg and lazily by status reads while still empty.
   */
  installations?: StoredInstallation[];
  installations_checked_at?: number;
};

function decryptState(envelope: EncryptedEnvelope | null): StoredGithubState {
  if (!envelope) return {};
  try {
    return decryptJson<StoredGithubState>(envelope);
  } catch {
    return {};
  }
}

/** The envelope minus in-flight nonces — what an active row carries. */
function withoutNonces(state: StoredGithubState): StoredGithubState {
  const copy = { ...state };
  delete copy.oauth_state;
  delete copy.install_state;
  return copy;
}

function presetOf(state: StoredGithubState): GithubScopeSet {
  return state.preset ?? "repo";
}

function clientOf(state: StoredGithubState): GithubClient | null {
  return clientOfKind(state.client ?? CLIENT_KIND_FOR_PRESET[presetOf(state)]);
}

// --- start -----------------------------------------------------------------

export async function startGithubConnect(input: {
  tenantId: string;
  ownerUserId: string | null;
  /** Per-agent connect: bind the credential to this agent (the doctrine model). */
  agentId?: string | null;
  /** Who is performing the OAuth dance — audit stamp on the per-agent row. */
  connectedBy?: string | null;
  /** Consent preset; omitted ⇒ the full-access `repo` preset. */
  scopeSet?: GithubScopeSet | null;
}): Promise<{ authUrl: string; scopeSet: GithubScopeSet }> {
  const preset: GithubScopeSet = input.scopeSet ?? "repo";
  const client = clientForPreset(preset);
  if (!client) {
    throw new Error(
      preset === "read"
        ? "The read-only GitHub connection is not configured (set GITHUB_APP_CLIENT_ID / GITHUB_APP_CLIENT_SECRET / GITHUB_APP_SLUG)."
        : preset === "write"
          ? "The selected-repositories GitHub connection is not configured (set GITHUB_WRITE_APP_CLIENT_ID / GITHUB_WRITE_APP_CLIENT_SECRET / GITHUB_WRITE_APP_SLUG)."
          : "GitHub is not configured (set GITHUB_OAUTH_CLIENT_ID / GITHUB_OAUTH_CLIENT_SECRET).",
    );
  }
  const nonce = randomBytes(16).toString("base64url");
  // The pending envelope pins the preset and the app for the callback: the
  // code exchange must use the secret of the app the person consented to.
  const pending = encryptJson({ oauth_state: nonce, client: client.kind, preset });
  let state: string;
  if (input.agentId) {
    const connectedBy = input.connectedBy ?? input.ownerUserId;
    if (!connectedBy) {
      throw new Error("github: a per-agent connect requires the connecting user");
    }
    state = signAgentState(input.tenantId, input.agentId, connectedBy, nonce);
    // Per-agent rows keep owner_user_id NULL — that column is the member-row
    // key, and leaving it null keeps this row out of every member lookup.
    const { error } = await supabaseAdmin()
      .from("tenant_llm_oauth_creds")
      .upsert(
        {
          tenant_id: input.tenantId,
          agent_id: input.agentId,
          owner_user_id: null,
          connected_by_user_id: connectedBy,
          provider: PROVIDER,
          oauth_data_enc: pending,
          status: "pending",
          error: null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "tenant_id,provider,agent_id" },
      );
    if (error) throw new Error(`github connect start failed: ${error.message}`);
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
          oauth_data_enc: pending,
          status: "pending",
          error: null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "tenant_id,provider,owner_user_id" },
      );
    if (error) throw new Error(`github connect start failed: ${error.message}`);
  }

  const authUrl = new URL(GITHUB_AUTHORIZE_URL);
  authUrl.search = new URLSearchParams({
    client_id: client.id,
    redirect_uri: redirectUri(),
    // The classic app's consent is its scope string; the GitHub App's is
    // fixed in its registration and GitHub ignores `scope` for it.
    ...(client.kind === "oauth-app" ? { scope: OAUTH_APP_SCOPE } : {}),
    state,
    // Ask for the account chooser: without it GitHub reuses whichever account
    // the browser is signed in as, so someone connecting a second agent to a
    // DIFFERENT account silently gets the first one again. Honoured by GitHub
    // Apps; classic OAuth Apps ignore the unknown parameter rather than
    // erroring, so it is safe to send for both.
    prompt: "select_account",
  }).toString();

  return { authUrl: authUrl.toString(), scopeSet: preset };
}

// --- callback --------------------------------------------------------------

export type GithubComplete =
  | {
      ok: true;
      tenantId: string;
      preset: GithubScopeSet;
      /**
       * `install`: the token reaches no repository yet — send the popup on
       * to `installUrl`, GitHub's repository picker, which returns to the
       * callback with the install state. `done`: close the popup.
       */
      next: "done" | "install";
      installUrl: string | null;
      /** GitHub App connections: repositories the token can reach (null for `repo`). */
      repositoryCount: number | null;
    }
  | { ok: false; error: string };

export async function completeGithubOAuth(input: {
  /** Absent on an install-leg return that GitHub sends without a fresh code. */
  code: string | null;
  state: string;
}): Promise<GithubComplete> {
  const parsed = verifyState(input.state);
  if (!parsed) return { ok: false, error: "invalid or tampered state" };
  const admin = supabaseAdmin();
  const rowQuery = admin
    .from("tenant_llm_oauth_creds")
    .select("id, oauth_data_enc, status")
    .eq("tenant_id", parsed.tenantId)
    .eq("provider", PROVIDER);
  const { data: row } = await (parsed.kind === "agent"
    ? rowQuery.eq("agent_id", parsed.agentId)
    : rowQuery.eq("owner_user_id", parsed.ownerUserId)
  ).maybeSingle<Pick<CredsRow, "id" | "oauth_data_enc" | "status">>();
  if (!row) return { ok: false, error: "connection was not started" };

  const stored = decryptState(row.oauth_data_enc);
  // Two legs share this callback, told apart by which stored nonce the state
  // carries: the consent leg (a pending row's `oauth_state`) and the install
  // leg (an active GitHub App row's `install_state`).
  const leg =
    stored.oauth_state && stored.oauth_state === parsed.nonce
      ? "consent"
      : stored.install_state && stored.install_state === parsed.nonce
        ? "install"
        : null;
  if (!leg) return { ok: false, error: "state does not match a pending connection" };
  if (leg === "consent" && !input.code) return { ok: false, error: "Missing code in the callback." };

  const preset = presetOf(stored);
  const client = clientOf(stored);
  if (!client) return { ok: false, error: "GitHub is no longer configured for this connection." };

  let tokens: StoredGithubState;
  let accessToken: string;
  if (input.code) {
    const exchanged = await exchangeCode(client, input.code);
    if (!exchanged.ok) {
      // A failed exchange on the install leg leaves the active row alone —
      // the consent that made it active still stands.
      if (leg === "consent") {
        await admin
          .from("tenant_llm_oauth_creds")
          .update({
            status: "error",
            error: `Sign-in failed: ${exchanged.error.slice(0, 300)}`,
            updated_at: new Date().toISOString(),
          })
          .eq("id", row.id);
      }
      return { ok: false, error: exchanged.error };
    }
    accessToken = exchanged.accessToken;
    const account = await fetchGithubAccount(accessToken);
    tokens = {
      ...(exchanged.refreshToken ? { refresh_token: exchanged.refreshToken } : {}),
      access_token: accessToken,
      ...(exchanged.expiresIn ? { expires_in: exchanged.expiresIn } : {}),
      tokens_issued_at: Date.now(),
      ...(account
        ? { login: account.login, user_id: account.id }
        : stored.login
          ? { login: stored.login, ...(stored.user_id ? { user_id: stored.user_id } : {}) }
          : {}),
      client: client.kind,
      preset,
      ...(stored.installations ? { installations: stored.installations } : {}),
    };
  } else {
    // The install leg came back without a code (the app's setup redirect
    // rather than its OAuth-during-install one): keep the tokens we hold,
    // refreshed if they lapsed while the person was picking repositories.
    const fresh = await freshenTokens(admin, row.id, withoutNonces(stored), client);
    if (!fresh.ok) return { ok: false, error: fresh.error };
    tokens = fresh.tokens;
    accessToken = fresh.accessToken;
  }

  // A GitHub App token reaches only installed repositories — learn which. A
  // listing failure keeps whatever list the row already had.
  if (isGithubAppKind(client.kind)) {
    const listed = await fetchInstallations(accessToken);
    if (listed) tokens.installations = listed;
    tokens.installations_checked_at = Date.now();
  }
  const installations = tokens.installations ?? [];
  // Bounce to the picker only from the consent leg: an install leg that still
  // reports nothing (the person backed out of the picker) ends here, and the
  // card's "choose repositories" affordance offers the round-trip again.
  const bounce =
    leg === "consent" && isGithubAppKind(client.kind) && installations.length === 0
      ? installScreenUrl(client.kind)
      : null;
  let installUrl: string | null = null;
  if (bounce) {
    const installNonce = randomBytes(16).toString("base64url");
    tokens.install_state = installNonce;
    installUrl = `${bounce}?${new URLSearchParams({ state: resignState(parsed, installNonce) })}`;
  }

  const { error } = await admin
    .from("tenant_llm_oauth_creds")
    .update({
      oauth_data_enc: encryptJson(tokens),
      // GitHub identity is the login, not an email — that's what `gh auth
      // status` shows and what the user recognizes on the connect card.
      account_email: tokens.login ? `@${tokens.login}` : null,
      status: "active",
      error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id);
  if (error) return { ok: false, error: error.message };

  return {
    ok: true,
    tenantId: parsed.tenantId,
    preset,
    next: installUrl ? "install" : "done",
    installUrl,
    repositoryCount:
      isGithubAppKind(client.kind) ? summarizeInstallations(installations).repositoryCount : null,
  };
}

type ExchangeResult =
  | { ok: true; accessToken: string; refreshToken?: string; expiresIn?: number }
  | { ok: false; error: string };

async function exchangeCode(client: GithubClient, code: string): Promise<ExchangeResult> {
  return await postTokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri(),
    client_id: client.id,
    client_secret: client.secret,
  });
}

/**
 * GitHub's token endpoint serves both the code exchange and the refresh, and
 * defaults to a form-encoded body — `Accept: application/json` is what makes
 * it JSON. It also answers 200 with `{error, error_description}` on failure,
 * so a non-2xx check alone would let a failed exchange through.
 */
async function postTokenRequest(params: Record<string, string>): Promise<ExchangeResult> {
  let res: Response;
  try {
    res = await fetch(GITHUB_TOKEN_URL, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body: new URLSearchParams(params),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  const text = await res.text();
  if (!res.ok) return { ok: false, error: `${res.status} ${text.slice(0, 300)}` };
  let json: {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: "token response was not JSON" };
  }
  if (json.error) {
    return { ok: false, error: `${json.error}: ${json.error_description ?? ""}`.trim() };
  }
  if (!json.access_token) return { ok: false, error: "token response missing access token" };
  return {
    ok: true,
    accessToken: json.access_token,
    // Absent for a classic OAuth App — the token simply never expires.
    ...(json.refresh_token ? { refreshToken: json.refresh_token } : {}),
    ...(json.expires_in ? { expiresIn: json.expires_in } : {}),
  };
}

async function githubGet<T>(accessToken: string, path: string): Promise<T | undefined> {
  try {
    const res = await fetch(`${GITHUB_API_URL}${path}`, {
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: "application/vnd.github+json",
        "user-agent": "agent-os",
        "x-github-api-version": "2022-11-28",
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return undefined;
    return (await res.json()) as T;
  } catch {
    return undefined;
  }
}

/** A live page for the chat picker. A GitHub App grant enumerates only its installations. */
export async function listGithubRepositories(
  token: Extract<MintedGithubToken, { ok: true }>,
  { page, installationPage }: RepositoryCursor,
): Promise<RepositoryList> {
  type Repo = { full_name: string };
  const query = `per_page=100&page=${page}`;
  let repos: Repo[] | undefined;
  let next: RepositoryCursor | null = null;
  if (isSelectedRepositoriesPreset(token.preset)) {
    const installations = await githubGet<{ total_count: number; installations: { id: number }[] }>(
      token.accessToken, `/user/installations?per_page=1&page=${installationPage}`,
    );
    if (!installations) throw new Error("Could not list installations.");
    const installation = installations.installations[0];
    if (!installation) return { repositories: [], next: null };
    const list = await githubGet<{ total_count: number; repositories: Repo[] }>(
      token.accessToken, `/user/installations/${installation.id}/repositories?${query}`,
    );
    repos = list?.repositories;
    if (list && list.total_count > page * 100) next = { page: page + 1, installationPage };
    else if (installations.total_count > installationPage) next = { page: 1, installationPage: installationPage + 1 };
  } else {
    repos = await githubGet<Repo[]>(token.accessToken, `/user/repos?sort=pushed&${query}`);
    if (repos?.length === 100) next = { page: page + 1, installationPage: 1 };
  }
  if (!Array.isArray(repos)) throw new Error("Could not list repositories.");
  return { repositories: repos.map((repo) => repo.full_name).filter(isGithubRepository), next };
}

async function fetchGithubAccount(
  accessToken: string,
): Promise<{ login: string; id: number } | undefined> {
  const body = await githubGet<{ login?: string; id?: number }>(accessToken, "/user");
  if (!body || typeof body.login !== "string" || typeof body.id !== "number") return undefined;
  return { login: body.login, id: body.id };
}

/**
 * The issuing GitHub App's installations a user token can reach, with their
 * repositories. `GET /user/installations` is scoped to the app that issued the
 * token, so this answers "where is OUR app installed for this account". The
 * repository list is a display summary for the card (capped); GitHub enforces
 * the real boundary on every API call the runtime makes.
 */
async function fetchInstallations(
  accessToken: string,
): Promise<StoredInstallation[] | undefined> {
  type InstallationList = {
    installations?: Array<{
      id?: number;
      account?: { login?: string };
      html_url?: string;
      repository_selection?: string;
    }>;
  };
  type RepositoryList = { total_count?: number; repositories?: Array<{ full_name?: string }> };
  const body = await githubGet<InstallationList>(accessToken, "/user/installations?per_page=100");
  if (!body || !Array.isArray(body.installations)) return undefined;
  const out: StoredInstallation[] = [];
  let budget = MAX_REPOSITORIES;
  for (const inst of body.installations.slice(0, MAX_INSTALLATIONS)) {
    if (typeof inst.id !== "number") continue;
    const repos = await githubGet<RepositoryList>(
      accessToken,
      `/user/installations/${inst.id}/repositories?per_page=100`,
    );
    const names = (repos?.repositories ?? [])
      .map((repo) => repo.full_name)
      .filter((name): name is string => typeof name === "string")
      .slice(0, Math.max(0, budget));
    budget -= names.length;
    out.push({
      id: inst.id,
      account: inst.account?.login ?? "",
      html_url: typeof inst.html_url === "string" ? inst.html_url : null,
      repository_selection: inst.repository_selection === "all" ? "all" : "selected",
      repositories: names,
      repository_count: repos?.total_count ?? names.length,
    });
  }
  return out;
}

function summarizeInstallations(installations: StoredInstallation[]): {
  repositories: string[];
  repositoryCount: number;
  allRepositories: boolean;
  manageUrl: string | null;
} {
  return {
    repositories: installations.flatMap((inst) => inst.repositories).slice(0, MAX_REPOSITORIES),
    repositoryCount: installations.reduce((sum, inst) => sum + inst.repository_count, 0),
    allRepositories: installations.some((inst) => inst.repository_selection === "all"),
    manageUrl: installations.find((inst) => inst.html_url)?.html_url ?? null,
  };
}

// --- status / disconnect ---------------------------------------------------

export type GithubStatus = {
  status: "disconnected" | "pending" | "active" | "error";
  /** The connected GitHub login as `@octocat` (the lane's identity line). */
  accountEmail: string | null;
  error: string | null;
  /** Which row answered: the agent's own connection or a member fallback row. */
  source: GithubCredentialSource | null;
  /** Presets the platform can serve — the card offers a choice only when there is more than one. */
  availablePresets: GithubScopeSet[];
  /** The preset this connection was made with; null while disconnected. */
  preset: GithubScopeSet | null;
  /** GitHub App connections: repositories the token reaches (display summary, capped). */
  repositories: string[];
  repositoryCount: number | null;
  /** GitHub App connections: installed with "all repositories" on at least one account. */
  allRepositories: boolean;
  /**
   * GitHub App connections whose token reaches no repository yet — the install
   * screen was skipped or nothing was selected. Reconnecting sends the
   * person back to it.
   */
  needsInstall: boolean;
  /** GitHub's settings page for the installation, where repositories are edited. */
  manageUrl: string | null;
};

const EMPTY_READ_SUMMARY = {
  repositories: [] as string[],
  repositoryCount: null as number | null,
  allRepositories: false,
  needsInstall: false,
  manageUrl: null as string | null,
};

export async function getGithubStatus(
  tenantId: string,
  scope: GithubCredentialScope,
): Promise<GithubStatus> {
  const admin = supabaseAdmin();
  const found = await findCredsRow<
    Pick<CredsRow, "id" | "status" | "account_email" | "error" | "oauth_data_enc">
  >(admin, tenantId, scope, "id, status, account_email, error, oauth_data_enc");
  const availablePresets = availableGithubScopeSets();
  if (!found) {
    return {
      status: "disconnected",
      accountEmail: null,
      error: null,
      source: null,
      availablePresets,
      preset: null,
      ...EMPTY_READ_SUMMARY,
    };
  }
  const status = (found.row.status ?? "disconnected") as GithubStatus["status"];
  let stored = decryptState(found.row.oauth_data_enc);
  const preset = status === "disconnected" ? null : presetOf(stored);
  const base = {
    status,
    accountEmail: found.row.account_email,
    error: found.row.error,
    source: found.source,
    availablePresets,
    preset,
  };
  if (status !== "active" || !isGithubAppKind(stored.client)) {
    return { ...base, ...EMPTY_READ_SUMMARY };
  }

  // Self-heal an empty repository set: GitHub may have finished the install
  // without returning to the callback (the app's redirect settings, a closed
  // popup), so while the row says "nothing yet" a status read re-asks GitHub
  // — at most once a minute, and never marking the row for a failed check.
  const stale = (stored.installations_checked_at ?? 0) + INSTALL_RECHECK_MS < Date.now();
  if ((stored.installations ?? []).length === 0 && stale) {
    const client = clientOf(stored);
    const fresh = client ? await freshenTokens(admin, found.row.id, stored, client) : null;
    if (fresh?.ok) {
      const listed = await fetchInstallations(fresh.accessToken);
      const next: StoredGithubState = {
        ...fresh.tokens,
        ...(listed ? { installations: listed } : {}),
        installations_checked_at: Date.now(),
      };
      await admin
        .from("tenant_llm_oauth_creds")
        .update({ oauth_data_enc: encryptJson(next), updated_at: new Date().toISOString() })
        .eq("id", found.row.id);
      stored = next;
    }
  }

  const installations = stored.installations ?? [];
  return {
    ...base,
    ...summarizeInstallations(installations),
    needsInstall: installations.length === 0,
  };
}

export async function disconnectGithub(
  tenantId: string,
  scope: GithubCredentialScope,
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
    if (error) throw new Error(`github disconnect failed: ${error.message}`);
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
  if (error) throw new Error(`github disconnect failed: ${error.message}`);
}

// --- mint ------------------------------------------------------------------

export type MintedGithubToken =
  | {
      ok: true;
      accessToken: string;
      /** Null for a classic OAuth-App token, which does not expire. */
      expiresAt: number | null;
      login: string | null;
      userId: number | null;
      /**
       * What the token can do: full access as the account (`repo`), or read-only
       * (`read`) / read & write (`write`) on the installed repositories.
       */
      preset: GithubScopeSet;
    }
  | { ok: false; status: number; error: string };

type Freshened =
  | { ok: true; tokens: StoredGithubState; accessToken: string; expiresAt: number | null }
  | { ok: false; error: string; refreshFailed: boolean };

/**
 * A usable access token for the row, refreshing through the issuing app when
 * the stored one lapsed. No refresh token ⇒ a classic OAuth App: the stored
 * token is the whole credential and never expires, so replay it (and never
 * blank the row for an "expiry" it doesn't have). Persists the rotated tokens
 * — GitHub rotates the refresh token on every use, and the NEXT refresh would
 * fail with a used one.
 */
async function freshenTokens(
  admin: ReturnType<typeof supabaseAdmin>,
  rowId: string,
  tokens: StoredGithubState,
  client: GithubClient | null,
): Promise<Freshened> {
  const missing = { ok: false as const, error: "the GitHub connection needs to be reconnected" };
  if (!tokens.refresh_token) {
    return tokens.access_token
      ? { ok: true, tokens, accessToken: tokens.access_token, expiresAt: null }
      : { ...missing, refreshFailed: false };
  }
  const issuedAt = tokens.tokens_issued_at ?? 0;
  const expiresAt = tokens.expires_in && issuedAt ? issuedAt + tokens.expires_in * 1000 : null;
  if (tokens.access_token && expiresAt !== null && expiresAt >= Date.now() + REFRESH_SKEW_MS) {
    return { ok: true, tokens, accessToken: tokens.access_token, expiresAt };
  }
  if (!client) {
    return {
      ok: false,
      error: "GitHub is no longer configured for this connection",
      refreshFailed: true,
    };
  }
  const refreshed = await postTokenRequest({
    grant_type: "refresh_token",
    refresh_token: tokens.refresh_token,
    client_id: client.id,
    client_secret: client.secret,
  });
  if (!refreshed.ok) return { ok: false, error: refreshed.error, refreshFailed: true };
  // Only an active row is ever refreshed, so a consent nonce here is stale;
  // an install nonce is NOT — the person may still be on GitHub's repository
  // picker, and its return has to verify after the token rolled over.
  const next: StoredGithubState = {
    ...tokens,
    refresh_token: refreshed.refreshToken ?? tokens.refresh_token,
    access_token: refreshed.accessToken,
    tokens_issued_at: Date.now(),
  };
  delete next.oauth_state;
  if (refreshed.expiresIn) next.expires_in = refreshed.expiresIn;
  else delete next.expires_in;
  await admin
    .from("tenant_llm_oauth_creds")
    .update({ oauth_data_enc: encryptJson(next), updated_at: new Date().toISOString() })
    .eq("id", rowId);
  return {
    ok: true,
    tokens: next,
    accessToken: refreshed.accessToken,
    expiresAt: refreshed.expiresIn ? Date.now() + refreshed.expiresIn * 1000 : null,
  };
}

export async function mintGithubAccessToken(
  tenantId: string,
  scope: GithubCredentialScope,
): Promise<MintedGithubToken> {
  const admin = supabaseAdmin();
  const found = await findCredsRow<Pick<CredsRow, "id" | "oauth_data_enc" | "status">>(
    admin,
    tenantId,
    scope,
    "id, oauth_data_enc, status",
  );
  if (!found) return { ok: false, status: 404, error: "no github connection" };
  const row = found.row;
  if (row.status !== "active") {
    return { ok: false, status: 409, error: "the GitHub connection needs to be reconnected" };
  }

  const tokens = decryptState(row.oauth_data_enc);
  const fresh = await freshenTokens(admin, row.id, tokens, clientOf(tokens));
  if (!fresh.ok) {
    if (fresh.refreshFailed) {
      await admin
        .from("tenant_llm_oauth_creds")
        .update({
          status: "error",
          error: `Token refresh failed: ${fresh.error.slice(0, 400)}`,
          updated_at: new Date().toISOString(),
        })
        .eq("id", row.id);
    }
    return { ok: false, status: 409, error: "the GitHub connection needs to be reconnected" };
  }
  return {
    ok: true,
    accessToken: fresh.accessToken,
    expiresAt: fresh.expiresAt,
    preset: presetOf(tokens),
    ...(await resolveIdentity(admin, row.id, fresh.tokens, fresh.accessToken)),
  };
}

/**
 * The connected account, for the `gh` config the runtime writes. Normally read
 * straight from the stored envelope; when it is missing — the `/user` call at
 * callback time failed, or the row predates identity capture — fetch it once
 * and backfill, so a connection never gets permanently stuck without a login
 * (the runtime tool refuses to write a credential file without one).
 */
async function resolveIdentity(
  admin: ReturnType<typeof supabaseAdmin>,
  rowId: string,
  tokens: StoredGithubState,
  accessToken: string,
): Promise<{ login: string | null; userId: number | null }> {
  if (tokens.login) return { login: tokens.login, userId: tokens.user_id ?? null };
  const account = await fetchGithubAccount(accessToken);
  if (!account) return { login: null, userId: null };
  const { data } = await admin
    .from("tenant_llm_oauth_creds")
    .select("oauth_data_enc")
    .eq("id", rowId)
    .maybeSingle<Pick<CredsRow, "oauth_data_enc">>();
  // Re-read before writing: a concurrent refresh may have rotated the tokens
  // since we decrypted, and blindly re-encrypting our stale copy would undo it.
  const current = decryptState(data?.oauth_data_enc ?? null);
  await admin
    .from("tenant_llm_oauth_creds")
    .update({
      oauth_data_enc: encryptJson({ ...current, login: account.login, user_id: account.id }),
      account_email: `@${account.login}`,
      updated_at: new Date().toISOString(),
    })
    .eq("id", rowId);
  return { login: account.login, userId: account.id };
}
