// Slack ACCESS — the agent signed in to a person's own Slack (the `slack`
// connection lane, docs/plans/connection-lanes.md).
//
// Not the Slack CHANNEL (slack-register.ts). The channel is the agent's own bot,
// the place people REACH the agent; access is an account the agent USES — it
// searches, reads and posts in Slack as the person who connected it, the same
// way the `gws` lane makes it act as a Google account. The two are separate
// apps on purpose: an agent can have either without the other, disconnecting
// one never touches the other, and the person approving the access install
// sees exactly what it asks for (user scopes, no bot, no events).
//
// WHY A PER-AGENT APP, NOT ONE AGENT OS APP. A single app installed across many
// customers is "commercially distributed": until it is approved for the Slack
// Marketplace, Slack caps its `conversations.history` / `.replies` at one call
// a minute (15 messages each) and bars it from Slack's MCP server. An app
// created INSIDE the customer's own Slack is an internal app, exempt from both.
// The channel flow already mints exactly that with the App-Configuration token
// the customer pastes (slack-config.ts), so access reuses the same chain —
// nobody pastes a second token, and an agent computer default covers both.
//
// Shape of the flow (the channel's, minus the bot and the channel flag):
//   1. `POST /admin/connections/slack/register` → mint/update the agent's
//      access app with the agent's App-Config chain, return the authorize URL.
//   2. The person approves the install; Slack redirects to
//      `GET /api/connections/slack/oauth/callback` on the runtime, which lands
//      in `completeSlackAccessOAuth`: exchange the code, keep the USER token.
//   3. The control plane polls `GET /admin/connections/slack/status`.
//
// WHERE THE TOKEN LIVES. The runtime secret store, never `process.env` (see
// PER_AGENT_SLACK_KEY_RE in secrets.ts): a user token reads that person's DMs.
// The slack_* tools read it per call with `readSlackAccessCredential`. Token
// rotation stays off, so the token does not expire; disconnect revokes it.

import type { RuntimeEnv } from "./config.js";
import { clamp } from "./slack-manifest.js";
import { slackConfigStatus } from "./slack-config.js";
import {
  publicBaseUrl,
  signSlackOAuthState,
  slackApiPost,
  SlackRegisterError,
  verifySlackOAuthState,
  withConfigToken,
} from "./slack-register.js";
import {
  patchRuntimeSecrets,
  readRuntimeSecretValues,
  type RuntimeSecretStore,
} from "./secrets.js";
import {
  isDeadTokenError,
  missingSlackAccessScopes,
  SLACK_ACCESS_USER_SCOPES,
  slackAccessSecretKeys,
} from "./slack-access-store.js";

export {
  isDeadTokenError,
  missingSlackAccessScopes,
  readSlackAccessCredential,
  SLACK_ACCESS_USER_SCOPES,
  slackAccessSecretKeys,
  type SlackAccessCredential,
} from "./slack-access-store.js";

const SLACK_API_BASE = "https://slack.com/api";
const SLACK_TIMEOUT_MS = 30_000;

/** The install's identity keys — what a disconnect or a fresh app clears. */
function identityKeys(agentSlug: string): string[] {
  const keys = slackAccessSecretKeys(agentSlug);
  return [
    keys.userToken,
    keys.connectedBy,
    keys.userId,
    keys.userName,
    keys.teamId,
    keys.teamName,
    keys.teamUrl,
    keys.scopes,
  ];
}

export function slackAccessOAuthRedirectUrl(env: RuntimeEnv): string {
  return `${publicBaseUrl(env)}/api/connections/slack/oauth/callback`;
}

// Slack manifest limits, counted in bytes (see slack-manifest.ts).
const MAX_APP_NAME = 35;
const MAX_SHORT_DESCRIPTION = 140;

/**
 * The access app's manifest: user scopes only — no bot user, no event
 * subscriptions, no interactivity — so the install screen lists nothing but
 * what the agent will do as the person. Exported for tests.
 */
export function buildSlackAccessManifest(options: {
  name: string;
  oauthRedirectUrl: string;
}): Record<string, unknown> {
  const base = options.name.trim() || "Agent OS agent";
  return {
    display_information: {
      // The person sees this name on the consent screen and later under their
      // authorized apps; "(access)" tells it apart from the agent's bot app.
      name: clamp(`${base} (access)`, MAX_APP_NAME),
      description: clamp(
        `Lets the Agent OS agent "${base}" search, read and post in Slack as the person who connects it.`,
        MAX_SHORT_DESCRIPTION,
      ),
    },
    oauth_config: {
      redirect_urls: [options.oauthRedirectUrl],
      scopes: { user: [...SLACK_ACCESS_USER_SCOPES] },
    },
    settings: {
      org_deploy_enabled: false,
      socket_mode_enabled: false,
      token_rotation_enabled: false,
    },
  };
}

// --- Register --------------------------------------------------------------

export type SlackAccessRegisterResult = {
  appId: string;
  /** Where the person's browser goes to approve the install. */
  authorizationUrl: string;
  /** True when an earlier access app was updated in place. */
  reusedApp: boolean;
};

/**
 * Mint (or update in place) the agent's access app and return the authorize
 * URL. Throws `SlackConfigError` when no App-Config chain is available — the
 * route turns that into the typed 409 the card answers with the token form.
 */
export async function registerSlackAccess(
  deps: { env: RuntimeEnv; store: RuntimeSecretStore },
  input: {
    agentSlug: string;
    agentName: string;
    returnUrl?: string | null;
    /** The Agent OS user starting the connect — the only person the token will act for. */
    connectedBy?: string | null;
  },
): Promise<SlackAccessRegisterResult> {
  const { env, store } = deps;
  const keys = slackAccessSecretKeys(input.agentSlug);
  const stored = readRuntimeSecretValues(store, "slack");
  const manifest = buildSlackAccessManifest({
    name: input.agentName,
    oauthRedirectUrl: slackAccessOAuthRedirectUrl(env),
  });

  let appId = stored[keys.appId] ?? null;
  let clientId = stored[keys.clientId] ?? null;
  let reusedApp = false;

  // Reconnects update the existing app (a grown scope list lands this way)
  // instead of leaving one dead app per connect; a failed update — say the app
  // was deleted in Slack — falls through to a fresh create.
  if (appId && clientId) {
    try {
      await withConfigToken(deps, input.agentSlug, (token) =>
        slackApiPost("apps.manifest.update", token, { app_id: appId, manifest }),
      );
      reusedApp = true;
    } catch (err) {
      if (!(err instanceof SlackRegisterError)) throw err;
      console.warn(
        `[slack-access] manifest update failed for ${input.agentSlug} (app ${appId}); minting a fresh app:`,
        err.message,
      );
      appId = null;
      clientId = null;
    }
  }

  if (!appId || !clientId) {
    const created = await withConfigToken(deps, input.agentSlug, (token) =>
      slackApiPost("apps.manifest.create", token, { manifest }),
    );
    const credentials = created.credentials as
      | { client_id?: string; client_secret?: string }
      | undefined;
    appId = typeof created.app_id === "string" ? created.app_id : null;
    clientId = credentials?.client_id ?? null;
    if (!appId || !clientId || !credentials?.client_secret) {
      throw new SlackRegisterError(
        "incomplete_response",
        "Slack created the app but returned incomplete credentials",
      );
    }
    await patchRuntimeSecrets({
      env,
      store,
      namespace: "slack",
      patch: {
        [keys.appId]: appId,
        [keys.clientId]: clientId,
        [keys.clientSecret]: credentials.client_secret,
        // A token from the app this one replaces is dead with it.
        ...Object.fromEntries(identityKeys(input.agentSlug).map((key) => [key, null])),
      },
      source: "slack-access",
    });
  }
  probeCache.delete(input.agentSlug);

  const authorize = new URL("https://slack.com/oauth/v2/authorize");
  authorize.searchParams.set("client_id", clientId);
  authorize.searchParams.set("user_scope", SLACK_ACCESS_USER_SCOPES.join(","));
  authorize.searchParams.set("redirect_uri", slackAccessOAuthRedirectUrl(env));
  authorize.searchParams.set(
    "state",
    signSlackOAuthState(env.gatewaySecret, {
      agentSlug: input.agentSlug,
      returnUrl: input.returnUrl ?? null,
      purpose: "access",
      actor: input.connectedBy ?? null,
    }),
  );
  return { appId, authorizationUrl: authorize.toString(), reusedApp };
}

// --- OAuth completion ------------------------------------------------------

type SlackWebResponse = {
  ok?: boolean;
  error?: string;
  [key: string]: unknown;
};

async function slackForm(
  method: string,
  params: Record<string, string>,
  token?: string,
): Promise<SlackWebResponse> {
  try {
    const response = await fetch(`${SLACK_API_BASE}/${method}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: new URLSearchParams(params),
      signal: AbortSignal.timeout(SLACK_TIMEOUT_MS),
    });
    return (await response.json()) as SlackWebResponse;
  } catch (err) {
    throw new SlackRegisterError(
      "network_error",
      `could not reach Slack (${method}): ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export type SlackAccessOAuthResult = {
  agentSlug: string;
  returnUrl: string | null;
  teamName: string | null;
  userName: string | null;
};

/**
 * Handle Slack's redirect: verify the signed state (and that it was minted for
 * THIS install), exchange the code with the agent's access-app credentials,
 * and keep the person's user token plus who they are.
 */
export async function completeSlackAccessOAuth(
  deps: { env: RuntimeEnv; store: RuntimeSecretStore },
  input: { code: string; state: string },
): Promise<SlackAccessOAuthResult> {
  const { env, store } = deps;
  const verified = verifySlackOAuthState(env.gatewaySecret, input.state);
  if (!verified || verified.purpose !== "access") {
    throw new SlackRegisterError("bad_state", "the authorization link is invalid or has expired");
  }
  const keys = slackAccessSecretKeys(verified.agentSlug);
  const stored = readRuntimeSecretValues(store, "slack");
  const clientId = stored[keys.clientId];
  const clientSecret = stored[keys.clientSecret];
  if (!clientId || !clientSecret) {
    throw new SlackRegisterError(
      "missing_app",
      "this agent has no Slack access app — start the connect again from the agent computer",
    );
  }

  const data = await slackForm("oauth.v2.access", {
    code: input.code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: slackAccessOAuthRedirectUrl(env),
  });
  const authed = data.authed_user as
    | { id?: string; access_token?: string; scope?: string }
    | undefined;
  const team = data.team as { id?: string; name?: string } | undefined;
  if (!data.ok || !authed?.access_token || !authed.id) {
    throw new SlackRegisterError(
      data.error ?? "oauth_failed",
      `Slack rejected the install: ${data.error ?? "no user token came back"}`,
    );
  }

  // Who signed in, and the workspace URL permalinks and the card link to.
  // Best-effort: the token is what matters, and both calls can be retried by
  // the status poll's probe.
  const identity = await describeSlackUser(authed.access_token, authed.id);

  await patchRuntimeSecrets({
    env,
    store,
    namespace: "slack",
    patch: {
      [keys.userToken]: authed.access_token,
      [keys.connectedBy]: verified.actor,
      [keys.userId]: authed.id,
      [keys.userName]: identity.userName,
      [keys.teamId]: team?.id ?? identity.teamId,
      [keys.teamName]: team?.name ?? identity.teamName,
      [keys.teamUrl]: identity.teamUrl,
      [keys.scopes]: authed.scope ?? null,
    },
    source: "slack-access",
  });
  probeCache.delete(verified.agentSlug);

  return {
    agentSlug: verified.agentSlug,
    returnUrl: verified.returnUrl,
    teamName: team?.name ?? identity.teamName,
    userName: identity.userName,
  };
}

async function describeSlackUser(
  token: string,
  userId: string,
): Promise<{ userName: string | null; teamId: string | null; teamName: string | null; teamUrl: string | null }> {
  const out = {
    userName: null as string | null,
    teamId: null as string | null,
    teamName: null as string | null,
    teamUrl: null as string | null,
  };
  try {
    const auth = await slackForm("auth.test", {}, token);
    if (auth.ok) {
      out.teamId = typeof auth.team_id === "string" ? auth.team_id : null;
      out.teamName = typeof auth.team === "string" ? auth.team : null;
      out.teamUrl = typeof auth.url === "string" ? auth.url : null;
      out.userName = typeof auth.user === "string" ? auth.user : null;
    }
    const info = await slackForm("users.info", { user: userId }, token);
    const user = info.user as
      | { real_name?: string; profile?: { display_name?: string; real_name?: string } }
      | undefined;
    const name =
      user?.profile?.real_name?.trim() || user?.real_name?.trim() || user?.profile?.display_name?.trim();
    if (info.ok && name) out.userName = name;
  } catch (err) {
    console.warn(
      "[slack-access] identity lookup failed:",
      err instanceof Error ? err.message : err,
    );
  }
  return out;
}

// --- Disconnect ------------------------------------------------------------

/**
 * Revoke the person's token at Slack, then forget it. The app credentials stay
 * so a reconnect updates the same app. A revoke Slack cannot answer still
 * forgets the token — this store holds the only copy, so the token is unusable
 * either way — and says so, so the card can tell the person to remove the app
 * under their Slack settings if they want it gone there too.
 */
export async function disconnectSlackAccess(
  deps: { env: RuntimeEnv; store: RuntimeSecretStore },
  agentSlug: string,
): Promise<{ ok: true; revoked: boolean }> {
  const keys = slackAccessSecretKeys(agentSlug);
  const token = readRuntimeSecretValues(deps.store, "slack")[keys.userToken];
  let revoked = false;
  if (token) {
    try {
      const result = await slackForm("auth.revoke", {}, token);
      // Already revoked / signed out at Slack counts: the token is dead.
      revoked = result.ok === true || isDeadTokenError(result.error);
    } catch (err) {
      console.warn(
        `[slack-access] revoke failed for ${agentSlug}; forgetting the token anyway:`,
        err instanceof Error ? err.message : err,
      );
    }
  } else {
    revoked = true;
  }
  await patchRuntimeSecrets({
    env: deps.env,
    store: deps.store,
    namespace: "slack",
    patch: Object.fromEntries(identityKeys(agentSlug).map((key) => [key, null])),
    source: "slack-access",
  });
  probeCache.delete(agentSlug);
  return { ok: true, revoked };
}

// --- Status ----------------------------------------------------------------

export type SlackAccessStatus = {
  /** Lane core: disconnected → nothing; pending → app minted, install not done. */
  status: "disconnected" | "pending" | "active" | "error";
  /** An App-Config chain this agent can mint with (its own or the default). */
  configured: boolean;
  configSource: "agent" | "workspace" | null;
  workspaceConfigured: boolean;
  /** An access app exists for this agent. */
  registered: boolean;
  appId: string | null;
  /** The Agent OS user who connected it — the only person it works for. */
  connectedBy: string | null;
  userId: string | null;
  userName: string | null;
  teamId: string | null;
  teamName: string | null;
  teamUrl: string | null;
  missingScopes: string[];
  error: string | null;
};

// A status poll runs every few seconds while a card waits for the install, and
// the checklist reads it on every page open — probe the token at most once a
// minute per agent. Cleared on every connect/disconnect.
const PROBE_TTL_MS = 60_000;
const probeCache = new Map<string, { at: number; dead: string | null }>();

async function probeToken(agentSlug: string, token: string): Promise<string | null> {
  const cached = probeCache.get(agentSlug);
  if (cached && Date.now() - cached.at < PROBE_TTL_MS) return cached.dead;
  let dead: string | null = null;
  try {
    const result = await slackForm("auth.test", {}, token);
    if (!result.ok && isDeadTokenError(result.error)) dead = result.error ?? "invalid_auth";
  } catch {
    // Slack unreachable says nothing about the token — never cry wolf.
  }
  probeCache.set(agentSlug, { at: Date.now(), dead });
  return dead;
}

export async function slackAccessStatus(
  store: RuntimeSecretStore,
  agentSlug: string,
): Promise<SlackAccessStatus> {
  const keys = slackAccessSecretKeys(agentSlug);
  const stored = readRuntimeSecretValues(store, "slack");
  const config = slackConfigStatus(store, agentSlug);
  const token = stored[keys.userToken] ?? null;
  const registered = Boolean(stored[keys.appId] && stored[keys.clientId]);
  const missingScopes = token ? missingSlackAccessScopes(stored[keys.scopes]) : [];

  let status: SlackAccessStatus["status"] = registered ? "pending" : "disconnected";
  let error: string | null = null;
  if (token) {
    const dead = await probeToken(agentSlug, token);
    if (dead) {
      status = "error";
      error = `Slack signed this agent out (${dead}). Reconnect to keep working in Slack.`;
    } else if (missingScopes.length > 0) {
      status = "error";
      error = `This connection predates permissions the agent now uses (${missingScopes.join(", ")}). Reconnect to grant them.`;
    } else {
      status = "active";
    }
  }

  return {
    status,
    configured: config.configured,
    configSource: config.source,
    workspaceConfigured: config.workspaceConfigured,
    registered,
    appId: stored[keys.appId] ?? null,
    connectedBy: token ? (stored[keys.connectedBy] ?? null) : null,
    userId: token ? (stored[keys.userId] ?? null) : null,
    userName: token ? (stored[keys.userName] ?? null) : null,
    teamId: token ? (stored[keys.teamId] ?? null) : null,
    teamName: token ? (stored[keys.teamName] ?? null) : null,
    teamUrl: token ? (stored[keys.teamUrl] ?? null) : null,
    missingScopes,
    error,
  };
}
