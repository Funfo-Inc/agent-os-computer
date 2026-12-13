// Slack channel registration flow (the agent_view / per-agent-adapter path).
//
// Replaces the legacy `SlackProvider.connect()` for NEW connections: the
// provider's manifest builder still emits the deprecated `assistant_view`
// experience, and Slack no longer accepts it for newly created apps. This flow
// mints (or updates) one Slack app per agent with an `agent_view` manifest
// (slack-manifest.ts), runs the OAuth install, and stores the credentials as
// per-agent runtime secrets — the same shape as Lark's scan-to-create
// (lark-register.ts) and LINE's paste flow (line-register.ts). The adapter
// itself is `@chat-adapter/slack` wired per-agent in channels.ts.
//
// Shape of the flow (register is NOT synchronous like LINE — there is an OAuth
// round trip in the middle, like Lark's scan):
//   1. `POST /admin/channels/slack/register` → mint/update the app with THIS
//      AGENT's own App-Config chain (slack-config.ts owns rotation), persist
//      the app credentials, return the OAuth authorize URL.
//   2. The operator's browser installs the app; Slack redirects to
//      `GET /api/channels/slack/oauth/callback` on the runtime, which lands in
//      `completeSlackOAuth`: exchange the code, persist the bot token, flip the
//      agent's channel flag (→ reloadAgents builds the adapter).
//   3. The control plane polls `GET /admin/channels/slack/status` and flips the
//      mirror row to active.
//
// Order matters, same reasoning as Lark/LINE: creds go into the secret store
// (→ process.env for the adapter subset) BEFORE `setAgentChannel` triggers
// `reloadAgents`, so the channels resolver sees them when it rebuilds.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { getEditorAgent, setAgentChannel, type AgentChannelConfig, type RuntimeState } from "./agents.js";
import { slackSecretKeys, slackSocketStatus } from "./channels.js";
import type { RuntimeEnv } from "./config.js";
import {
  getSlackConfigAccessToken,
  SlackConfigError,
} from "./slack-config.js";
import {
  buildAgentSlackManifest,
  manifestAllowsDirectMessages,
  manifestHasAgentView,
  SLACK_AGENT_BOT_SCOPES,
} from "./slack-manifest.js";
import { fetchBotProfile } from "./slack-bot-info.js";
import {
  patchRuntimeSecrets,
  readRuntimeSecretValues,
  type RuntimeSecretStore,
} from "./secrets.js";

const SLACK_API_BASE = "https://slack.com/api";
const SLACK_TIMEOUT_MS = 30_000;
// How long the authorize URL's signed state stays valid. Long enough for an
// operator to log into Slack mid-flow, short enough that a leaked URL goes
// stale the same day.
const OAUTH_STATE_TTL_MS = 30 * 60_000;

export class SlackRegisterError extends Error {
  constructor(
    /** Slack's `error` code, or a local one (`bad_state`, `missing_app`). */
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Slack API `error` codes that mean the config ACCESS token needs a rotation. */
const EXPIRED_TOKEN_ERRORS = new Set(["token_expired", "invalid_auth", "not_authed"]);

export type SlackApiResponse = {
  ok?: boolean;
  error?: string;
  errors?: Array<{ pointer?: string; message?: string }>;
  response_metadata?: { messages?: string[] };
  [key: string]: unknown;
};

export async function slackApiPost(
  method: string,
  token: string,
  body: Record<string, unknown> | URLSearchParams,
): Promise<SlackApiResponse> {
  let data: SlackApiResponse;
  try {
    const response = await fetch(`${SLACK_API_BASE}/${method}`, {
      method: "POST",
      headers: {
        "Content-Type": body instanceof URLSearchParams ? "application/x-www-form-urlencoded" : "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: body instanceof URLSearchParams ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(SLACK_TIMEOUT_MS),
    });
    data = (await response.json()) as SlackApiResponse;
  } catch (err) {
    throw new SlackRegisterError(
      "network_error",
      `could not reach Slack (${method}): ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!data.ok) {
    let details = data.error ?? "unknown_error";
    if (data.errors?.length) {
      details += ": " + data.errors.map((e) => `${e.pointer}: ${e.message}`).join(", ");
    }
    if (data.response_metadata?.messages?.length) {
      details += " — " + data.response_metadata.messages.join(", ");
    }
    throw new SlackRegisterError(data.error ?? "unknown_error", `${method} failed: ${details}`);
  }
  return data;
}

/**
 * Run a manifest API call with THIS AGENT's config access token, retrying once
 * with a forced rotation when the stored access token has aged out (~12h TTL,
 * and registers can be months apart). The token is per agent, so a call here
 * can only ever reach the app that this agent's own chain minted.
 */
export async function withConfigToken<T>(
  deps: { env: RuntimeEnv; store: RuntimeSecretStore },
  agentSlug: string,
  fn: (token: string) => Promise<T>,
): Promise<T> {
  const token = await getSlackConfigAccessToken(deps, agentSlug);
  try {
    return await fn(token);
  } catch (err) {
    if (err instanceof SlackRegisterError && EXPIRED_TOKEN_ERRORS.has(err.code)) {
      const fresh = await getSlackConfigAccessToken(deps, agentSlug, { forceRotate: true });
      return fn(fresh);
    }
    throw err;
  }
}

/** Did Slack reject a manifest over agent_view / the Messages tab? Exported for tests. */
export function isAgentViewRejection(err: unknown): boolean {
  return err instanceof SlackRegisterError && /agent_view|messages_tab/i.test(err.message);
}

// --- OAuth state -----------------------------------------------------------
//
// The authorize URL round-trips through the operator's browser, so the
// callback must prove the request originated from this runtime's register
// flow and bind it to one agent. HMAC over the payload with the gateway
// secret does both; no server-side session needed.

/**
 * Which install a signed state belongs to. The agent's CHANNEL app (its bot,
 * this module) and its ACCESS app (the person's own Slack, slack-access.ts)
 * share this signing scheme, so the purpose is signed in too — a state minted
 * for one callback must never complete the other. States from before the field
 * existed carry none and read as `channel`, the only install there was.
 */
export type SlackOAuthPurpose = "channel" | "access";

type OAuthStatePayload = {
  agentSlug: string;
  purpose?: SlackOAuthPurpose;
  /**
   * The Agent OS user who started the connect (access installs only): the
   * access token is theirs to use, and the callback records it, signed here so
   * the browser round trip cannot swap it.
   */
  actor?: string | null;
  /** Where to send the operator's browser after the install completes. */
  returnUrl: string | null;
  exp: number;
  nonce: string;
};

function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

function stateSignature(secret: string, encodedPayload: string): string {
  return b64url(createHmac("sha256", secret).update(encodedPayload).digest());
}

/** Exported for tests. */
export function signSlackOAuthState(
  secret: string,
  input: {
    agentSlug: string;
    returnUrl?: string | null;
    purpose?: SlackOAuthPurpose;
    actor?: string | null;
    now?: number;
  },
): string {
  const payload: OAuthStatePayload = {
    agentSlug: input.agentSlug,
    purpose: input.purpose ?? "channel",
    ...(input.actor ? { actor: input.actor } : {}),
    returnUrl: input.returnUrl ?? null,
    exp: (input.now ?? Date.now()) + OAUTH_STATE_TTL_MS,
    nonce: b64url(randomBytes(9)),
  };
  const encoded = b64url(Buffer.from(JSON.stringify(payload), "utf8"));
  return `${encoded}.${stateSignature(secret, encoded)}`;
}

/** Exported for tests. Returns null on any mismatch — never throws. */
export function verifySlackOAuthState(
  secret: string,
  state: string,
  now = Date.now(),
): {
  agentSlug: string;
  returnUrl: string | null;
  purpose: SlackOAuthPurpose;
  actor: string | null;
} | null {
  const dot = state.lastIndexOf(".");
  if (dot <= 0) return null;
  const encoded = state.slice(0, dot);
  const signature = state.slice(dot + 1);
  const expected = stateSignature(secret, encoded);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let payload: OAuthStatePayload;
  try {
    payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as OAuthStatePayload;
  } catch {
    return null;
  }
  if (typeof payload.agentSlug !== "string" || !payload.agentSlug) return null;
  if (typeof payload.exp !== "number" || payload.exp < now) return null;
  return {
    agentSlug: payload.agentSlug,
    returnUrl: typeof payload.returnUrl === "string" ? payload.returnUrl : null,
    purpose: payload.purpose === "access" ? "access" : "channel",
    actor: typeof payload.actor === "string" && payload.actor ? payload.actor : null,
  };
}

// --- Register --------------------------------------------------------------

export type SlackRegisterResult = {
  appId: string;
  /** Where the operator's browser goes to install the app. */
  authorizationUrl: string;
  /** True when an earlier minted app was updated in place instead of re-created. */
  reusedApp: boolean;
};

export function publicBaseUrl(env: RuntimeEnv): string {
  const base = env.slack.publicBaseUrl;
  if (!base) {
    throw new SlackRegisterError(
      "no_public_url",
      "this runtime has no public URL configured, so Slack cannot reach it",
    );
  }
  return base.replace(/\/$/, "");
}

export function slackWebhookUrl(env: RuntimeEnv, agentSlug: string): string {
  return `${publicBaseUrl(env)}/api/agents/${encodeURIComponent(agentSlug)}/channels/slack/webhook`;
}

export function slackOAuthRedirectUrl(env: RuntimeEnv): string {
  return `${publicBaseUrl(env)}/api/channels/slack/oauth/callback`;
}

/**
 * Mint (or update in place) the agent's Slack app and return the OAuth
 * authorize URL. Does NOT enable the channel — that happens when the OAuth
 * callback lands (`completeSlackOAuth`), the same "creds before flag" order as
 * the other channels.
 */
export async function registerSlackChannel(
  deps: { state: RuntimeState; store: RuntimeSecretStore },
  input: {
    agentSlug: string;
    agentName: string;
    description?: string | null;
    returnUrl?: string | null;
    /**
     * The agent's avatar as a base64 PNG (square, ≥512px), rendered by the
     * control plane. Becomes the minted app's icon — best-effort, a failed
     * upload never fails the register.
     */
    iconPngBase64?: string | null;
    /**
     * Can people DM the bot? An explicit choice (the setup card's "who can
     * reach it") wins. Omitted, a reconnect keeps what the app has in Slack
     * right now — a workspace admin may have turned the Messages tab off there,
     * and reconnecting from Agent OS must not quietly turn it back on — and a
     * first connect defaults to on.
     */
    directMessages?: boolean | null;
  },
): Promise<SlackRegisterResult> {
  const env = deps.state.env;
  const keys = slackSecretKeys(input.agentSlug);
  const stored = readRuntimeSecretValues(deps.store, "slack");

  const configDeps = { env, store: deps.store };
  let appId = stored[keys.appId] ?? null;
  let clientId = stored[keys.clientId] ?? null;
  let reusedApp = false;

  // Who can reach the bot is a Slack setting: read it back before rewriting
  // the manifest rather than resetting it to ours.
  let directMessages = input.directMessages ?? null;
  let agentView = true;
  if (appId && directMessages === null) {
    try {
      const live = await withConfigToken(configDeps, input.agentSlug, (token) =>
        slackApiPost("apps.manifest.export", token, { app_id: appId }),
      );
      directMessages = manifestAllowsDirectMessages(live.manifest);
      if (directMessages === false) agentView = manifestHasAgentView(live.manifest);
    } catch (err) {
      if (err instanceof SlackConfigError) throw err;
      // The update below fails the same way and mints a fresh app, which takes
      // the default — nothing to preserve on an app Slack can't find.
    }
  }
  const dmsOff = directMessages === false;
  const manifestFor = (withAgentView: boolean) =>
    buildAgentSlackManifest({
      name: input.agentName,
      agentSlug: input.agentSlug,
      description: input.description,
      webhookUrl: slackWebhookUrl(env, input.agentSlug),
      oauthRedirectUrl: slackOAuthRedirectUrl(env),
      directMessages: !dmsOff,
      agentView: withAgentView,
    });
  // A channels-only app keeps Slack's agent experience when Slack allows it
  // without a Messages tab; if Slack refuses that pairing, it goes without
  // (the bot still answers @mentions in its channels).
  const withManifest = async <T>(call: (manifest: Record<string, unknown>) => Promise<T>): Promise<T> => {
    try {
      return await call(manifestFor(agentView));
    } catch (err) {
      if (!dmsOff || !agentView || !isAgentViewRejection(err)) throw err;
      agentView = false;
      return call(manifestFor(false));
    }
  };

  // A re-connect updates the previously minted app in place (keeps the
  // workspace tidy and the app's install grant intact) instead of littering
  // one dead app per connect. Fall through to a fresh create when the update
  // fails — e.g. the app was deleted from the Slack console.
  if (appId && clientId) {
    try {
      await withManifest((manifest) =>
        withConfigToken(configDeps, input.agentSlug, (token) =>
          slackApiPost("apps.manifest.update", token, { app_id: appId, manifest }),
        ),
      );
      reusedApp = true;
    } catch (err) {
      if (err instanceof SlackConfigError) throw err;
      console.warn(
        `[slack-register] manifest update failed for ${input.agentSlug} (app ${appId}); minting a fresh app:`,
        err instanceof Error ? err.message : err,
      );
      appId = null;
      clientId = null;
    }
  }

  if (!appId || !clientId) {
    const created = await withManifest((manifest) =>
      withConfigToken(configDeps, input.agentSlug, (token) =>
        slackApiPost("apps.manifest.create", token, { manifest }),
      ),
    );
    const credentials = created.credentials as
      | { client_id?: string; client_secret?: string; signing_secret?: string }
      | undefined;
    appId = typeof created.app_id === "string" ? created.app_id : null;
    clientId = credentials?.client_id ?? null;
    if (!appId || !clientId || !credentials?.client_secret || !credentials.signing_secret) {
      throw new SlackRegisterError(
        "incomplete_response",
        "Slack created the app but returned incomplete credentials",
      );
    }
    await patchRuntimeSecrets({
      env,
      store: deps.store,
      namespace: "slack",
      patch: {
        [keys.appId]: appId,
        [keys.clientId]: clientId,
        [keys.clientSecret]: credentials.client_secret,
        [keys.signingSecret]: credentials.signing_secret,
        // A fresh app invalidates any install of the one it replaces — drop
        // the stale bot creds so the status route reports "awaiting install"
        // instead of an installed bot whose token belongs to a dead app.
        [keys.botToken]: null,
        [keys.botUserId]: null,
        [keys.teamId]: null,
        [keys.teamName]: null,
      },
      source: "slack-register",
    });
  }

  // Give the app the agent's face. On the update path this refreshes the icon
  // too (a rename may change the held-letter image). Best-effort by design:
  // `apps.icon.set` is undocumented (see uploadSlackAppIcon), so a failure
  // logs and the register proceeds — the app just keeps Slack's default icon.
  if (input.iconPngBase64) {
    try {
      await uploadSlackAppIcon(configDeps, input.agentSlug, appId, input.iconPngBase64);
    } catch (err) {
      console.warn(
        `[slack-register] icon upload failed for ${input.agentSlug} (app ${appId}); continuing:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  const authorize = new URL("https://slack.com/oauth/v2/authorize");
  authorize.searchParams.set("client_id", clientId);
  authorize.searchParams.set("scope", SLACK_AGENT_BOT_SCOPES.join(","));
  authorize.searchParams.set("redirect_uri", slackOAuthRedirectUrl(env));
  authorize.searchParams.set(
    "state",
    signSlackOAuthState(env.gatewaySecret, {
      agentSlug: input.agentSlug,
      returnUrl: input.returnUrl ?? null,
    }),
  );
  return { appId, authorizationUrl: authorize.toString(), reusedApp };
}

/**
 * Set a minted app's icon. `apps.icon.set` is the endpoint Slack's own CLI
 * uses (slack-cli internal/api/icon.go) but it is NOT in the documented Web
 * API — hence callers treat it as best-effort and this module never lets it
 * fail a register. It takes the same App-Config access token as the manifest
 * calls, as multipart form data: `file` (square PNG, ≥512px) + `app_id`.
 * Exported for tests.
 */
export async function uploadSlackAppIcon(
  deps: { env: RuntimeEnv; store: RuntimeSecretStore },
  agentSlug: string,
  appId: string,
  pngBase64: string,
): Promise<void> {
  const bytes = Buffer.from(pngBase64, "base64");
  if (bytes.length === 0) {
    throw new SlackRegisterError("bad_icon", "icon payload is not valid base64");
  }
  await withConfigToken(deps, agentSlug, async (token) => {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(bytes)], { type: "image/png" }), "icon.png");
    form.set("app_id", appId);
    let data: SlackApiResponse;
    try {
      const response = await fetch(`${SLACK_API_BASE}/apps.icon.set`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
        signal: AbortSignal.timeout(SLACK_TIMEOUT_MS),
      });
      data = (await response.json()) as SlackApiResponse;
    } catch (err) {
      throw new SlackRegisterError(
        "network_error",
        `could not reach Slack (apps.icon.set): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!data.ok) {
      throw new SlackRegisterError(
        data.error ?? "unknown_error",
        `apps.icon.set failed: ${data.error ?? "unknown_error"}`,
      );
    }
  });
}

// --- OAuth completion ------------------------------------------------------

type OAuthAccessResponse = SlackApiResponse & {
  access_token?: string;
  bot_user_id?: string;
  app_id?: string;
  team?: { id?: string; name?: string };
};

export type SlackOAuthResult = {
  agentSlug: string;
  returnUrl: string | null;
  teamName: string | null;
};

/**
 * Handle Slack's OAuth redirect: verify the signed state, exchange the code
 * with the agent's own app credentials, persist the install, and enable the
 * channel (which hot-reloads the agent with the adapter attached).
 */
export async function completeSlackOAuth(
  deps: { state: RuntimeState; store: RuntimeSecretStore },
  input: { code: string; state: string },
): Promise<SlackOAuthResult> {
  const env = deps.state.env;
  const verified = verifySlackOAuthState(env.gatewaySecret, input.state);
  if (!verified || verified.purpose !== "channel") {
    throw new SlackRegisterError("bad_state", "the authorization link is invalid or has expired");
  }
  const keys = slackSecretKeys(verified.agentSlug);
  const stored = readRuntimeSecretValues(deps.store, "slack");
  const clientId = stored[keys.clientId];
  const clientSecret = stored[keys.clientSecret];
  if (!clientId || !clientSecret) {
    throw new SlackRegisterError(
      "missing_app",
      "this agent has no registered Slack app — start the connect again from the agent computer",
    );
  }

  let data: OAuthAccessResponse;
  try {
    const response = await fetch(`${SLACK_API_BASE}/oauth.v2.access`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: input.code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: slackOAuthRedirectUrl(env),
      }),
      signal: AbortSignal.timeout(SLACK_TIMEOUT_MS),
    });
    data = (await response.json()) as OAuthAccessResponse;
  } catch (err) {
    throw new SlackRegisterError(
      "network_error",
      `could not reach Slack to finish the install: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!data.ok || !data.access_token || !data.bot_user_id) {
    throw new SlackRegisterError(
      data.error ?? "oauth_failed",
      `Slack rejected the install: ${data.error ?? "unknown_error"}`,
    );
  }

  await patchRuntimeSecrets({
    env,
    store: deps.store,
    namespace: "slack",
    patch: {
      [keys.botToken]: data.access_token,
      [keys.botUserId]: data.bot_user_id,
      [keys.teamId]: data.team?.id ?? null,
      [keys.teamName]: data.team?.name ?? null,
    },
    source: "slack-register",
  });

  // Flip the channel flag — setAgentChannel merges at the platform key and
  // reloads agents, which builds the Slack adapter (channels.ts) now that the
  // env-mirrored creds are in place.
  await setAgentChannel(deps.state, verified.agentSlug, (current) => ({
    slack: nextSlackChannel(current.slack, { enabled: true }),
  }));

  return {
    agentSlug: verified.agentSlug,
    returnUrl: verified.returnUrl,
    teamName: data.team?.name ?? null,
  };
}

/**
 * Disable the Slack channel. Creds stay in the secret store (Lark/LINE
 * precedent) so a re-connect updates the same minted app instead of littering
 * a new one — the operator can delete the app from the Slack console if they
 * want it gone entirely.
 */
export async function disconnectSlackChannel(
  state: RuntimeState,
  agentSlug: string,
): Promise<void> {
  await setAgentChannel(state, agentSlug, (current) => ({
    slack: nextSlackChannel(current.slack, { enabled: false }),
  }));
}

/**
 * The Slack entry of an agent's channel config after a connect, a disconnect
 * or the "read recent channel messages" switch. What a change does not name
 * stays as it was: the owner's "don't read the channel" is a privacy choice,
 * and reconnecting the bot must not undo it. Only "off" is ever stored
 * (agents.ts `AgentChannelConfig`). Exported for tests.
 */
export function nextSlackChannel(
  current: AgentChannelConfig["slack"],
  change: { enabled?: boolean; channelMessages?: boolean },
): NonNullable<AgentChannelConfig["slack"]> {
  const enabled = change.enabled ?? current?.enabled === true;
  const reads = change.channelMessages ?? current?.channelMessages !== false;
  return { enabled, ...(reads ? {} : { channelMessages: false }) };
}

/**
 * Whether the agent reads a Slack channel's recent messages when it is
 * mentioned there, and may read further back (slack-channel-context.ts,
 * tools/channel-history.ts). On unless the owner said no. Returns what the
 * agent holds now, which the Channels tab shows.
 */
export async function updateSlackChannelMessages(
  state: RuntimeState,
  agentSlug: string,
  channelMessages: boolean,
): Promise<{ channelMessages: boolean }> {
  await setAgentChannel(state, agentSlug, (current) => ({
    slack: nextSlackChannel(current.slack, { channelMessages }),
  }));
  return { channelMessages };
}

// --- Status ----------------------------------------------------------------

export type SlackAgentStatus = {
  socket?: ReturnType<typeof slackSocketStatus>;
  /** An app has been minted for this agent (appId + client creds stored). */
  registered: boolean;
  /** The OAuth install completed (a bot token is stored). */
  installed: boolean;
  /** The agent's channel flag — false after a disconnect, creds or not. */
  enabled: boolean;
  /** The agent reads a channel's recent messages when mentioned there (off only when the owner said so). */
  channelMessages: boolean;
  appId: string | null;
  teamId: string | null;
  teamName: string | null;
  bot: { botUserId: string; name: string | null; avatarUrl: string | null } | null;
};

/**
 * Durable state of an agent's Slack connection under the register flow, read
 * by the control plane's reconcile. Never throws; the identity lookup is
 * best-effort exactly like slack-bot-info.ts.
 */
export async function slackAgentStatus(
  state: RuntimeState,
  store: RuntimeSecretStore,
  agentSlug: string,
): Promise<SlackAgentStatus> {
  const keys = slackSecretKeys(agentSlug);
  const stored = readRuntimeSecretValues(store, "slack");
  const appId = stored[keys.appId] ?? null;
  const botToken = stored[keys.botToken] ?? null;
  const botUserId = stored[keys.botUserId] ?? null;

  let enabled = false;
  let channelMessages = true;
  try {
    const agent = await getEditorAgent(state, agentSlug);
    enabled = Boolean(agent?.channels?.slack?.enabled);
    channelMessages = agent?.channels?.slack?.channelMessages !== false;
  } catch {
    // A broken editor read must not fail a status poll.
  }

  let bot: SlackAgentStatus["bot"] = null;
  if (botToken && botUserId) {
    const profile = await fetchBotProfile(botUserId, botToken);
    bot = { botUserId, ...profile };
  }

  const socket = state.env.edition === "local" && stored[keys.appToken] ? slackSocketStatus(agentSlug) : undefined;
  return {
    registered: Boolean(appId && (state.env.edition === "local" ? socket : stored[keys.clientId])),
    ...(socket ? { socket } : {}),
    installed: Boolean(botToken),
    enabled,
    channelMessages,
    appId,
    teamId: stored[keys.teamId] ?? null,
    teamName: stored[keys.teamName] ?? null,
    bot,
  };
}
