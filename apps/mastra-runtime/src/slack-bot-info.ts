// Resolve a Slack app's bot identity (the name/avatar users see inside Slack).
//
// Every connect mints a distinct Slack app per agent, so "which bot is this
// agent?" is a real question once a workspace has more than one — the same
// question lark-bot-info.ts answers for Lark, and the reason the Channels card
// shows an identity block rather than just a status dot.
//
// The stored installation already carries the durable identifiers (app id, bot
// user id, team); `users.info` adds the display name and avatar as Slack
// actually renders them, using the install's own bot token (the `users:read`
// scope is in the minted app's manifest).
//
// Best-effort by design: a failed lookup must never block a status poll, so
// callers get the identifiers with `name`/`avatarUrl` null rather than an error.
// SECRETS NEVER LEAVE THIS MODULE — the installation also holds the bot token,
// client secret and signing secret, and only the safe subset is returned.

import type { SlackInstallation } from "@mastra/slack";

export type SlackBotInfo = {
  appId: string;
  botUserId: string;
  /** Bot display name as shown in Slack; null when the lookup failed. */
  name: string | null;
  avatarUrl: string | null;
  teamId: string;
  teamName: string | null;
};

/** The one provider method this needs — narrow so tests can stand it up. */
export type SlackInstallationSource = {
  getInstallation(agentId: string): Promise<SlackInstallation | null>;
};

const USERS_INFO_URL = "https://slack.com/api/users.info";
const SLACK_TIMEOUT_MS = 10_000;

// Bot names/avatars change rarely; cache per bot user id so the control plane's
// status polls (every 3s while the Channels tab is open) don't hammer Slack.
// Failures cache too, briefly, so a revoked token doesn't retry every poll.
const CACHE_TTL_MS = 10 * 60 * 1_000;
const FAILURE_TTL_MS = 60 * 1_000;
const profileCache = new Map<
  string,
  { profile: { name: string | null; avatarUrl: string | null }; expiresAt: number }
>();

type UsersInfoResponse = {
  ok?: boolean;
  error?: string;
  user?: {
    name?: string;
    real_name?: string;
    profile?: {
      display_name?: string;
      real_name?: string;
      image_48?: string;
      image_72?: string;
      image_192?: string;
    };
  };
};

/** Exported for slack-register.ts, whose status route shows the same identity. */
export async function fetchBotProfile(
  botUserId: string,
  botToken: string,
): Promise<{ name: string | null; avatarUrl: string | null }> {
  const cached = profileCache.get(botUserId);
  if (cached && Date.now() < cached.expiresAt) return cached.profile;

  let profile: { name: string | null; avatarUrl: string | null } = {
    name: null,
    avatarUrl: null,
  };
  try {
    const url = `${USERS_INFO_URL}?user=${encodeURIComponent(botUserId)}`;
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${botToken}` },
      signal: AbortSignal.timeout(SLACK_TIMEOUT_MS),
    });
    const json = (await response.json().catch(() => null)) as UsersInfoResponse | null;
    if (json?.ok && json.user) {
      const p = json.user.profile ?? {};
      profile = {
        name: p.display_name || p.real_name || json.user.real_name || json.user.name || null,
        avatarUrl: p.image_192 || p.image_72 || p.image_48 || null,
      };
    } else {
      console.warn(
        `[slack-bot-info] users.info unavailable for ${botUserId}: ${json?.error ?? response.status}`,
      );
    }
  } catch (err) {
    console.warn(
      `[slack-bot-info] users.info failed for ${botUserId}:`,
      err instanceof Error ? err.message : err,
    );
  }

  profileCache.set(botUserId, {
    profile,
    expiresAt: Date.now() + (profile.name ? CACHE_TTL_MS : FAILURE_TTL_MS),
  });
  return profile;
}

/**
 * Identity of the Slack bot this agent is connected as, or `null` when the
 * agent has no active install. Never throws.
 */
export async function slackBotInfoForAgent(
  provider: SlackInstallationSource | null,
  agentSlug: string,
): Promise<SlackBotInfo | null> {
  if (!provider) return null;
  let install: SlackInstallation | null;
  try {
    install = await provider.getInstallation(agentSlug);
  } catch (err) {
    console.warn(
      `[slack-bot-info] installation lookup failed for ${agentSlug}:`,
      err instanceof Error ? err.message : err,
    );
    return null;
  }
  if (!install?.appId || !install.botUserId) return null;

  const profile = await fetchBotProfile(install.botUserId, install.botToken);
  return {
    appId: install.appId,
    botUserId: install.botUserId,
    // An explicit name passed to connect() wins, matching how the app was named.
    name: install.name || profile.name,
    avatarUrl: profile.avatarUrl,
    teamId: install.teamId,
    teamName: install.teamName ?? null,
  };
}
