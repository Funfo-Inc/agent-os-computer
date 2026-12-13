// Discord channel registration flow.
//
// BYO bot, LINE/Teams-shaped: Discord has no app-mint API we can drive, so the
// operator creates an application in the Discord Developer Portal and pastes
// its bot token. Everything else is read from the token itself
// (`GET /applications/@me`): the application id, the public key, the bot's
// name/avatar — and the two settings that decide whether this can work safely:
//
//   * Message Content Intent. Without it Discord refuses the Gateway login
//     (close code 4014) — the agent would look connected and never answer.
//   * "Public Bot". A public bot can be added to ANY server by anyone, who
//     could then spend this agent computer's model budget and reach whatever
//     the agent can reach. The server boundary is the only thing standing in
//     for Slack's workspace boundary here, so a public bot is refused.
//
// Registration is SYNCHRONOUS; the Gateway session opens when the rebuilt
// agent's channels initialize (discord-gateway.ts guards its lifecycle). Order
// matters, same as every other channel: creds go into the secret store
// (→ process.env) BEFORE `setAgentChannel` triggers `reloadAgents`.

import { setAgentChannel, type RuntimeState } from "./agents.js";
import { patchRuntimeSecrets, type RuntimeSecretStore } from "./secrets.js";

export const DISCORD_API = "https://discord.com/api/v10";

// Application flags (https://discord.com/developers/docs/resources/application#application-object-application-flags).
const GATEWAY_MESSAGE_CONTENT = 1 << 18;
const GATEWAY_MESSAGE_CONTENT_LIMITED = 1 << 19;

// What the agent needs in a server: see channels, read history (thread
// context), send, reply in and start threads (the adapter opens one per
// @mention), react (the "working on it" ack), embed links and attach files.
const PERMISSIONS = [
  10n, // VIEW_CHANNEL
  11n, // SEND_MESSAGES
  14n, // EMBED_LINKS
  15n, // ATTACH_FILES
  16n, // READ_MESSAGE_HISTORY
  6n, // ADD_REACTIONS
  35n, // CREATE_PUBLIC_THREADS
  38n, // SEND_MESSAGES_IN_THREADS
].reduce((bits, bit) => bits | (1n << bit), 0n);

/**
 * Env var names holding an agent's Discord bot credentials. Same slug→suffix
 * transform as the other channels. The bare `DISCORD_BOT_TOKEN` etc. must
 * never be set: the adapter auto-detects them, and one process hosts many
 * agents (channels.ts passes every option explicitly for the same reason).
 */
export function discordSecretKeys(agentSlug: string): {
  botToken: string;
  applicationId: string;
  publicKey: string;
} {
  const suffix = agentSlug.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  return {
    botToken: `DISCORD_BOT_TOKEN__${suffix}`,
    applicationId: `DISCORD_APPLICATION_ID__${suffix}`,
    publicKey: `DISCORD_PUBLIC_KEY__${suffix}`,
  };
}

/** A paste the operator can fix: bad token, missing intent, public bot. */
export class DiscordCredentialError extends Error {}

export type DiscordBotInfo = {
  applicationId: string;
  /** The bot user's name as people see it in Discord. */
  name: string;
  avatarUrl: string | null;
  /** Opens Discord's "add to server" screen with the permissions above. */
  inviteUrl: string;
};

type DiscordApplication = {
  id?: unknown;
  name?: unknown;
  icon?: unknown;
  verify_key?: unknown;
  flags?: unknown;
  bot_public?: unknown;
  bot?: { id?: unknown; username?: unknown; avatar?: unknown } | null;
};

export function discordInviteUrl(applicationId: string): string {
  const params = new URLSearchParams({
    client_id: applicationId,
    scope: "bot",
    permissions: PERMISSIONS.toString(),
  });
  return `https://discord.com/oauth2/authorize?${params.toString()}`;
}

/**
 * Judge a `GET /applications/@me` response. Pure so the refusal rules are
 * testable without Discord. Exported for tests.
 */
export function inspectDiscordApplication(app: DiscordApplication): {
  applicationId: string;
  publicKey: string;
  bot: DiscordBotInfo;
} {
  if (typeof app.id !== "string" || typeof app.verify_key !== "string") {
    throw new DiscordCredentialError("Discord didn't return an application for this token.");
  }
  const flags = typeof app.flags === "number" ? app.flags : 0;
  if ((flags & (GATEWAY_MESSAGE_CONTENT | GATEWAY_MESSAGE_CONTENT_LIMITED)) === 0) {
    throw new DiscordCredentialError(
      "Turn on the Message Content Intent (Developer Portal → Bot → Privileged Gateway Intents), then connect again — without it Discord won't deliver what people write to the bot.",
    );
  }
  if (app.bot_public === true) {
    throw new DiscordCredentialError(
      "This bot is public, so anyone could add it to their own server and use this agent. Turn off \"Public Bot\" (Developer Portal → Bot), then connect again.",
    );
  }
  const botId = typeof app.bot?.id === "string" ? app.bot.id : app.id;
  const avatar = typeof app.bot?.avatar === "string" ? app.bot.avatar : null;
  const icon = typeof app.icon === "string" ? app.icon : null;
  return {
    applicationId: app.id,
    publicKey: app.verify_key,
    bot: {
      applicationId: app.id,
      name:
        typeof app.bot?.username === "string"
          ? app.bot.username
          : typeof app.name === "string"
            ? app.name
            : "Discord bot",
      avatarUrl: avatar
        ? `https://cdn.discordapp.com/avatars/${botId}/${avatar}.png`
        : icon
          ? `https://cdn.discordapp.com/app-icons/${app.id}/${icon}.png`
          : null,
      inviteUrl: discordInviteUrl(app.id),
    },
  };
}

/** `GET /applications/@me` with the pasted bot token. */
export async function fetchDiscordApplication(botToken: string): Promise<DiscordApplication> {
  const response = await fetch(`${DISCORD_API}/applications/@me`, {
    headers: { Authorization: `Bot ${botToken}` },
  });
  const body = (await response.json().catch(() => null)) as
    | (DiscordApplication & { message?: unknown })
    | null;
  if (response.status === 401) {
    throw new DiscordCredentialError(
      "Discord rejected the bot token. Copy it again from Developer Portal → Bot → Reset Token.",
    );
  }
  if (!response.ok || !body) {
    const detail = typeof body?.message === "string" ? body.message : `HTTP ${response.status}`;
    throw new Error(`Discord application lookup failed: ${detail}`);
  }
  return body;
}

export async function registerDiscordChannel(
  deps: { state: RuntimeState; store: RuntimeSecretStore },
  input: { agentSlug: string; botToken: string },
): Promise<{ bot: DiscordBotInfo }> {
  // Validate BEFORE persisting anything — a bad paste must fail the connect
  // (DiscordCredentialError → 422), not wedge the agent with dead creds.
  const inspected = inspectDiscordApplication(await fetchDiscordApplication(input.botToken));

  // Discord fans every event out to each live session of a bot, so one bot on
  // two agents would make both answer every message. Refuse while another
  // agent is actually listening as this bot.
  const holder = agentListeningAs(deps.state, inspected.applicationId, input.agentSlug);
  if (holder) {
    throw new DiscordCredentialError(
      `This bot is already connected to the agent "${holder}". Disconnect it there first, or create a separate bot for this agent.`,
    );
  }

  const keys = discordSecretKeys(input.agentSlug);
  await patchRuntimeSecrets({
    env: deps.state.env,
    store: deps.store,
    namespace: "discord",
    patch: {
      [keys.botToken]: input.botToken,
      [keys.applicationId]: inspected.applicationId,
      [keys.publicKey]: inspected.publicKey,
    },
    source: "discord-register",
  });
  await setAgentChannel(deps.state, input.agentSlug, { discord: { enabled: true } });
  return { bot: inspected.bot };
}

/** Slug of another agent whose live Discord adapter is this application. */
function agentListeningAs(
  state: RuntimeState,
  applicationId: string,
  exceptSlug: string,
): string | null {
  for (const [slug, agent] of state.agents) {
    if (slug === exceptSlug) continue;
    if (process.env[discordSecretKeys(slug).applicationId] !== applicationId) continue;
    if (agent.getChannels()?.hasAdapter("discord")) return slug;
  }
  return null;
}

/**
 * Disable the Discord channel. The reload this triggers retires the adapter,
 * whose guarded `disconnect()` closes the Gateway session. Creds stay in the
 * secret store (LINE precedent) so a re-connect is a re-paste away at most.
 */
export async function disconnectDiscordChannel(
  state: RuntimeState,
  agentSlug: string,
): Promise<void> {
  await setAgentChannel(state, agentSlug, { discord: { enabled: false } });
}
