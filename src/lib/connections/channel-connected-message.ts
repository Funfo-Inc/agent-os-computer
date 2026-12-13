/**
 * The confirmation user-turn the in-chat channel card (`request_channel`)
 * sends once the agent's Slack / Lark bot goes live.
 *
 * Two readers, one string — the same compose/parse split as
 * `connection-connected-message.ts`. The AGENT reads it as plain text: it is
 * the "your next message confirms it" half of `request_channel`'s two-turn
 * contract, so it names the platform and the bot people will find there. The
 * WEB CHAT parses it back with `parseChannelConnectedMessage` to render the
 * same "connected" chip the connect card's confirmation gets. Every other
 * surface, and the transcript, keeps the plain form.
 *
 * Pure string work — no I/O — so the card, the renderer, and the unit test
 * can all import it.
 */

export type ChannelConnectedMessage = {
  /** Channel platform id (`slack`, `lark`) — what `request_channel` takes. */
  platform: string;
  /** Brand shown to the human ("Slack", "Lark"). */
  brand: string;
  /** Where people find the agent: the bot's name, and its Slack workspace when known. */
  bot: string | null;
  /** Slack: set up channels-only (no DMs), so the agent tells people to /invite it. */
  channelsOnly?: boolean;
};

const PREFIX = "[Channel connected: ";
const SUFFIX = ". The messaging channel is live — continue.]";
const BOT_SEP = " — ";
const CHANNELS_ONLY = " (channels only — no direct messages)";

export function composeChannelConnectedMessage(input: ChannelConnectedMessage): string {
  const bot = input.bot?.trim() ?? "";
  return `${PREFIX}${input.brand} (${input.platform})${bot ? `${BOT_SEP}${bot}` : ""}${
    input.channelsOnly ? CHANNELS_ONLY : ""
  }${SUFFIX}`;
}

/**
 * Inverse of `composeChannelConnectedMessage`, for RENDERING only. Returns
 * null for ordinary messages — render those untouched.
 */
export function parseChannelConnectedMessage(content: string): ChannelConnectedMessage | null {
  if (!content.startsWith(PREFIX) || !content.endsWith(SUFFIX)) return null;
  let inner = content.slice(PREFIX.length, content.length - SUFFIX.length);
  const channelsOnly = inner.endsWith(CHANNELS_ONLY);
  if (channelsOnly) inner = inner.slice(0, inner.length - CHANNELS_ONLY.length);
  if (!inner.trim()) return null;
  // Brand/platform never contain the separator; a bot name may, so split on
  // the FIRST occurrence and keep the rest whole.
  const sep = inner.indexOf(BOT_SEP);
  const head = (sep === -1 ? inner : inner.slice(0, sep)).trim();
  const bot = sep === -1 ? null : inner.slice(sep + BOT_SEP.length).trim() || null;
  const match = /^(.+) \(([a-z0-9-]+)\)$/.exec(head);
  if (!match) return null;
  const brand = match[1].trim();
  if (!brand) return null;
  return { platform: match[2], brand, bot, ...(channelsOnly ? { channelsOnly: true } : {}) };
}

/**
 * Where people will find the bot, as the confirmation names it: the bot's
 * name, plus its Slack workspace (Slack) or brand (Lark vs Feishu) — or, for
 * a phone line, the number people call.
 */
export function channelBotLabel(conn: {
  platform: string;
  displayName: string | null;
  teamName?: string | null;
  domain?: string | null;
  /** The phone channel keeps its E.164 number here. */
  externalAppId?: string | null;
}): string | null {
  if (conn.platform === "voice") return conn.externalAppId?.trim() || conn.displayName?.trim() || null;
  const name = conn.displayName?.trim() || null;
  const place =
    conn.platform === "slack"
      ? conn.teamName?.trim() || null
      : conn.platform === "lark" && conn.domain
        ? conn.domain === "lark"
          ? "Lark"
          : "Feishu"
        : null;
  if (name && place) return `${name} · ${place}`;
  return name ?? place;
}
