// The Slack ACCESS credential as data: its secret keys, the scopes it carries,
// and the reader the slack_* tools call. Split from slack-access.ts (the
// register/OAuth flow) on purpose: that module pulls in the channel register
// flow and through it the agents/channels graph, which tool modules must never
// import — tools.ts is itself imported by agents.ts.

import type { RuntimeEnv } from "./config.js";
import { loadRuntimeSecretStore, readRuntimeSecretValues } from "./secrets.js";

/**
 * User scopes the access app asks for — what the slack_* tools touch, nothing
 * more. Read: search, every conversation type's history and listing, people.
 * Write: posting as the person (`chat:write`) and opening a DM with someone
 * (`im:write`). Adding a scope here makes every connected agent report
 * `missingScopes` until its person reconnects, so the card says so.
 */
export const SLACK_ACCESS_USER_SCOPES = [
  "search:read",
  "channels:history",
  "channels:read",
  "groups:history",
  "groups:read",
  "im:history",
  "im:read",
  "im:write",
  "mpim:history",
  "mpim:read",
  "users:read",
  "users:read.email",
  "chat:write",
] as const;

export function slackAccessSecretKeys(agentSlug: string): {
  appId: string;
  clientId: string;
  clientSecret: string;
  userToken: string;
  userId: string;
  userName: string;
  teamId: string;
  teamName: string;
  teamUrl: string;
  scopes: string;
  connectedBy: string;
} {
  const suffix = agentSlug.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  return {
    appId: `SLACK_ACCESS_APP_ID__${suffix}`,
    clientId: `SLACK_ACCESS_CLIENT_ID__${suffix}`,
    clientSecret: `SLACK_ACCESS_CLIENT_SECRET__${suffix}`,
    userToken: `SLACK_ACCESS_USER_TOKEN__${suffix}`,
    userId: `SLACK_ACCESS_USER_ID__${suffix}`,
    userName: `SLACK_ACCESS_USER_NAME__${suffix}`,
    teamId: `SLACK_ACCESS_TEAM_ID__${suffix}`,
    teamName: `SLACK_ACCESS_TEAM_NAME__${suffix}`,
    teamUrl: `SLACK_ACCESS_TEAM_URL__${suffix}`,
    scopes: `SLACK_ACCESS_SCOPES__${suffix}`,
    connectedBy: `SLACK_ACCESS_CONNECTED_BY__${suffix}`,
  };
}

/** Slack error codes that mean the stored token no longer works. */
const DEAD_TOKEN_ERRORS = new Set([
  "invalid_auth",
  "token_revoked",
  "token_expired",
  "account_inactive",
  "not_authed",
  "user_removed_from_team",
  "team_disabled",
]);

export function isDeadTokenError(code: string | undefined | null): boolean {
  return typeof code === "string" && DEAD_TOKEN_ERRORS.has(code);
}

/** Scopes the current build asks for that a stored grant lacks. */
export function missingSlackAccessScopes(granted: string | null | undefined): string[] {
  if (granted === null || granted === undefined) return [];
  const have = new Set(
    granted
      .split(",")
      .map((scope) => scope.trim())
      .filter(Boolean),
  );
  return SLACK_ACCESS_USER_SCOPES.filter((scope) => !have.has(scope));
}

export type SlackAccessCredential = {
  token: string;
  /** The Agent OS user who connected it — the only person the tools act for. */
  connectedBy: string | null;
  userId: string | null;
  userName: string | null;
  teamId: string | null;
  teamName: string | null;
  teamUrl: string | null;
};

/**
 * The agent's Slack user token, read fresh from the encrypted store on every
 * call (the store is the only place it lives — never `process.env`). Null when
 * the agent is not connected.
 */
export async function readSlackAccessCredential(
  env: RuntimeEnv,
  agentSlug: string,
): Promise<SlackAccessCredential | null> {
  const store = await loadRuntimeSecretStore(env);
  const keys = slackAccessSecretKeys(agentSlug);
  const stored = readRuntimeSecretValues(store, "slack");
  const token = stored[keys.userToken];
  if (!token) return null;
  return {
    token,
    connectedBy: stored[keys.connectedBy] ?? null,
    userId: stored[keys.userId] ?? null,
    userName: stored[keys.userName] ?? null,
    teamId: stored[keys.teamId] ?? null,
    teamName: stored[keys.teamName] ?? null,
    teamUrl: stored[keys.teamUrl] ?? null,
  };
}

/**
 * May this turn use the agent's Slack connection? Only on behalf of the person
 * who connected it: the token reads THEIR DMs and private channels, and an
 * agent is often reachable by others — shared with the agent computer, in an
 * HQ group, behind a Lark or Slack bot. Per surface:
 *
 * - **web / assessment** — the person typing (`user_id`) is the connector.
 * - **channel** — the connector as that platform knows them: in Agent OS's
 *   own groups and projects (`agentos`) the sender id is their Agent OS user
 *   id; in Slack it is the Slack member id, signature-verified by the adapter,
 *   which must be the very member whose token this is (`userId`). Lark, LINE
 *   and the rest carry ids nobody has tied to the connector, so they are
 *   refused outright.
 * - **background** — the run's person when it has one (a dispatch from their
 *   chat), else the agent's owner (`owner_user_id`) for the owner's own
 *   scheduled work. Never the owner as a fallback on any other surface: a
 *   turn that names nobody, a stranger's Lark DM for one, must not reach a
 *   member's Slack.
 *
 * A connection that never recorded who made it is refused rather than
 * guessed. Pure; exported for tests.
 */
export function slackAccessAllowedFor(
  credential: Pick<SlackAccessCredential, "connectedBy" | "userId">,
  turn: {
    surface: "web" | "channel" | "background" | "assessment";
    userId: string | null;
    ownerUserId: string | null;
    channelPlatform: string | null;
    channelUserId: string | null;
  },
): boolean {
  const connector = credential.connectedBy;
  if (!connector) return false;
  switch (turn.surface) {
    case "web":
    case "assessment":
      return turn.userId === connector;
    case "channel":
      if (turn.channelPlatform === "agentos") return turn.channelUserId === connector;
      if (turn.channelPlatform === "slack") {
        return Boolean(credential.userId) && turn.channelUserId === credential.userId;
      }
      return false;
    case "background":
      return turn.userId ? turn.userId === connector : turn.ownerUserId === connector;
  }
}
