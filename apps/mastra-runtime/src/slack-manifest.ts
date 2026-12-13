// Slack app manifest for the per-agent adapter channel (slack-register.ts).
//
// Built for Slack's Agent messaging experience (`features.agent_view`), which
// replaced the deprecated assistant view (Chat/History tabs) in June 2026 —
// new Slack apps can only use agent_view, and every Agent OS connect mints a new
// app, so this builder must never emit `assistant_view`. Conversations live in
// the app's Messages tab and behave like regular DMs; the adapter is
// constructed with `agentView: true` to match (channels.ts).
//
// `assistant:write` stays in the scope list: agent_view apps still use
// `assistant.threads.setStatus` for the thinking indicator, and the adapter
// calls it from `startTyping` (failures are non-fatal, but without the scope
// every turn would log a warning).

/**
 * Bot scopes for a minted agent app. Everything the adapter's inbound
 * (DMs, @mentions, channel messages) and outbound (posts, edits, reactions,
 * status) paths touch, plus `users:read` for the bot-identity lookup
 * (slack-bot-info.ts).
 */
export const SLACK_AGENT_BOT_SCOPES = [
  // Messaging
  "chat:write",
  "chat:write.public",
  "im:write",
  // Reading messages
  "channels:history",
  "channels:read",
  "groups:history",
  "groups:read",
  "im:history",
  "im:read",
  "mpim:history",
  "mpim:read",
  // Mentions and users
  "app_mentions:read",
  "users:read",
  // Reactions and files
  "reactions:write",
  "files:read",
  // Thinking indicator (assistant.threads.setStatus works under agent_view too)
  "assistant:write",
] as const;

/**
 * Event subscriptions for a minted agent app. `app_home_opened` is the
 * DM-open signal under agent_view (the adapter applies suggested prompts on
 * it); `app_context_changed` is how Slack folds active-view context into the
 * agent conversation.
 */
export const SLACK_AGENT_BOT_EVENTS = [
  "app_mention",
  "message.channels",
  "message.groups",
  "message.im",
  "message.mpim",
  "app_home_opened",
  "app_context_changed",
] as const;

// Slack manifest field limits (manifest schema): app name 35, bot display
// name 80, short description 140, agent_description 300.
//
// Slack counts these in BYTES, not characters. A 55-character Japanese
// description is 155 UTF-8 bytes, so a `.length` check waved it through and
// Slack answered "The short description is too long" — every non-ASCII
// workspace hit this the moment its agent had a real description.
const MAX_APP_NAME = 35;
const MAX_BOT_DISPLAY_NAME = 80;
const MAX_SHORT_DESCRIPTION = 140;
const MAX_AGENT_DESCRIPTION = 300;

const ELLIPSIS = "…";
const utf8 = new TextEncoder();

/**
 * Trim to a UTF-8 byte budget, never splitting a character. Iterating with
 * `for…of` walks code points, so a surrogate pair (emoji) is kept or dropped
 * whole rather than cut in half into two invalid bytes.
 */
export function clamp(value: string, maxBytes: number): string {
  if (utf8.encode(value).length <= maxBytes) return value;
  const budget = maxBytes - utf8.encode(ELLIPSIS).length;
  let out = "";
  let used = 0;
  for (const char of value) {
    const size = utf8.encode(char).length;
    if (used + size > budget) break;
    out += char;
    used += size;
  }
  return out + ELLIPSIS;
}

/**
 * Slack's bot `display_name` is handle-shaped, and it rejects a name like
 * "LINE スペシャリスト" — with an error carrying no message at all, so there is
 * nothing in the response to relay to the operator. Rather than guess which
 * character offended it, reduce the name to the conservative set every Slack
 * bot handle uses and keep whatever survives: "LINE スペシャリスト" becomes
 * "LINE", which still reads as the agent.
 *
 * A name with nothing ASCII in it (「入金確認エージェント」) reduces to nothing,
 * so the agent's slug is the fallback — already handle-shaped by construction,
 * and stable. The app's own `display_information.name` keeps the real name;
 * this only constrains the bot handle.
 */
function botDisplayName(name: string, agentSlug: string): string {
  // The slug runs through the same reduction rather than being trusted as a
  // fallback: `handle || agentSlug` let a blank-but-truthy slug ("  ") through
  // as the handle, which is the empty value Slack rejected in the first place.
  const handle = (value: string): string =>
    value
      .replace(/[^\x20-\x7E]/g, "")
      .trim()
      .replace(/\s+/g, "-")
      .replace(/[^A-Za-z0-9_-]/g, "")
      .replace(/-{2,}/g, "-")
      .replace(/^[-_]+|[-_]+$/g, "");
  return clamp(handle(name) || handle(agentSlug) || "agent-os-agent", MAX_BOT_DISPLAY_NAME);
}

export type SlackAgentManifestOptions = {
  /** The agent's display name — becomes the app name, and seeds the bot handle. */
  name: string;
  /** Handle-shaped fallback when the name has nothing Slack accepts in it. */
  agentSlug: string;
  /** What the agent does, shown in the app directory card and agent UI. */
  description?: string | null;
  /**
   * Can people message the bot directly (its Messages tab)? Who reaches the
   * bot is Slack's call, not ours: on, every member of the workspace can DM
   * it; off, it is reachable only where it is a channel member, so channel
   * membership decides. Default on (every app minted before the choice).
   */
  directMessages?: boolean;
  /**
   * Include Slack's agent experience (`features.agent_view`). Default on. Off
   * only as the fallback for a channels-only app if Slack refuses agent_view
   * without a Messages tab (see slack-register.ts).
   */
  agentView?: boolean;
} & (
  | { socketMode: true }
  | { socketMode?: false; webhookUrl: string; oauthRedirectUrl: string }
);

/**
 * Whether a live manifest (`apps.manifest.export`) lets people DM the bot:
 * Messages tab on AND not read-only. Null when the manifest doesn't say.
 * Exported for tests.
 */
export function manifestAllowsDirectMessages(manifest: unknown): boolean | null {
  const home = (manifest as { features?: { app_home?: Record<string, unknown> } } | null)?.features
    ?.app_home;
  if (!home || typeof home.messages_tab_enabled !== "boolean") return null;
  return home.messages_tab_enabled && home.messages_tab_read_only_enabled !== true;
}

/** Does a live manifest carry Slack's agent experience? */
export function manifestHasAgentView(manifest: unknown): boolean {
  return Boolean((manifest as { features?: { agent_view?: unknown } } | null)?.features?.agent_view);
}

/**
 * The manifest JSON for `apps.manifest.create` / `apps.manifest.update`.
 * Everything the app needs is declared here — scopes, events, interactivity,
 * agent_view — so a minted app works without any console touch-up.
 */
export function buildAgentSlackManifest(
  options: SlackAgentManifestOptions,
): Record<string, unknown> {
  const name = clamp(options.name.trim() || "Agent OS Agent", MAX_APP_NAME);
  const description = options.description?.trim() || `${options.name} — an Agent OS agent`;
  const directMessages = options.directMessages ?? true;
  return {
    display_information: {
      name,
      description: clamp(description, MAX_SHORT_DESCRIPTION),
    },
    features: {
      app_home: {
        home_tab_enabled: false,
        // Agent conversations render in the Messages tab under agent_view.
        // Off = no DMs: the bot answers only in channels it is a member of.
        messages_tab_enabled: directMessages,
        messages_tab_read_only_enabled: !directMessages,
      },
      bot_user: {
        display_name: botDisplayName(options.name, options.agentSlug),
        always_online: true,
      },
      ...((options.agentView ?? true)
        ? { agent_view: { agent_description: clamp(description, MAX_AGENT_DESCRIPTION) } }
        : {}),
    },
    oauth_config: {
      ...(options.socketMode ? {} : { redirect_urls: [options.oauthRedirectUrl] }),
      scopes: {
        bot: [...SLACK_AGENT_BOT_SCOPES],
      },
    },
    settings: {
      event_subscriptions: {
        ...(options.socketMode ? {} : { request_url: options.webhookUrl }),
        bot_events: [...SLACK_AGENT_BOT_EVENTS],
      },
      interactivity: {
        is_enabled: true,
        ...(options.socketMode ? {} : { request_url: options.webhookUrl }),
      },
      org_deploy_enabled: false,
      socket_mode_enabled: options.socketMode === true,
      token_rotation_enabled: false,
    },
  };
}
