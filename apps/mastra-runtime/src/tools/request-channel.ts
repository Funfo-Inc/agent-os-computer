import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { cardDrawnByAnotherApp, connectCardTurn } from "../agentos-turns.js";
import { REQUEST_CONNECTION_TOOL_ID } from "./request-connection.js";

/**
 * `request_channel` — show the user a setup card, right in the chat, that
 * connects THIS agent to a channel people reach it on: its own Slack or Lark
 * bot that people DM or @mention where they already work, or a phone number
 * it answers.
 *
 * Sibling of `request_connection`, not a lane of it: a connection lane is an
 * account the agent USES (Google, freee, the Lark CLI sign-in), a channel is
 * where people REACH the agent. The tool itself does nothing but vouch: the
 * web chat renders the card from the call args, the card drives the same
 * connect flows as the agent's Channels tab (Lark scan-to-create QR; Slack
 * App-Config token + OAuth install; phone: paste a Twilio Account SID, Auth
 * Token and number), and the channel's live status is the source of truth —
 * no server record.
 *
 * Two-turn pattern like `ask_user` (docs/plans/ask-user-tool.md): the agent
 * ENDS ITS TURN after calling, and the live channel lands as the next user
 * message (`[Channel connected: …]`). A connect can sit unfinished across
 * runtime sleeps and redeploys — a suspended run cannot.
 *
 * Attached per turn on web-chat turns (agents.ts, beside the self tools) and
 * on turns in an Agent OS group that draws the card under the reply
 * (`connectCardTurn`, as for `request_connection`) — every agent can be put
 * in Slack or Lark, but only a person in the web app can finish the card. The
 * surface check below is the backstop for an explicit attach.
 */
export const REQUEST_CHANNEL_TOOL_ID = "request_channel";

/**
 * Channels the in-chat card can complete; the rest stay on the Channels tab.
 * `voice` is the phone channel's id on both planes (the web card, the Channels
 * tab, the connection row); agents say "phone", so that is accepted too.
 */
const CARD_PLATFORMS = ["slack", "lark", "voice"] as const;
type CardPlatform = (typeof CARD_PLATFORMS)[number];

const PLATFORM_ALIASES: Record<string, CardPlatform> = { phone: "voice" };

const PLATFORM_LABELS: Record<CardPlatform, string> = {
  slack: "Slack",
  lark: "Lark",
  voice: "phone number",
};

/** Channels that exist but are set up from the Channels tab, not the card. */
const TAB_ONLY_PLATFORMS: Record<string, string> = {
  // An agent that runs a LINE Official Account (the line_* tools) connects it
  // with `request_connection`'s 'line' lane, which is the channel too; the
  // refusal note below says so.
  line: "LINE",
  imessage: "iMessage",
  email: "Email",
  discord: "Discord",
  wechat: "WeChat",
  weixin: "WeChat",
  teams: "Microsoft Teams",
  "microsoft-teams": "Microsoft Teams",
};

export const REQUEST_CHANNEL_SYSTEM_PROMPT = `People can also reach you outside this web app: through a bot of your own in Slack or Lark that they message directly or @mention in their channels and group chats, or by calling a phone number you answer. When the user asks to talk to you in Slack or Lark, to add you to their Slack or Lark, or to connect you to a channel there, call \`${REQUEST_CHANNEL_TOOL_ID}\` with \`platform\` 'slack' or 'lark'; when they want people to be able to phone you, call it with 'phone'. The chat shows a setup card that walks them through it step by step (Lark: scan a QR code with the Lark app; Slack: follow the card to set up the agent’s own Slack app; on a personal computer it uses Socket Mode and asks for the app-level and bot tokens on the card; phone: paste the Account SID, Auth Token and phone number of their Twilio account), so never send them to a settings page when you can show the card. After calling it, END YOUR TURN with at most a one-line note. When their next message confirms it (\`[Channel connected: …]\`), tell them in a line or two how to reach you there, using the bot name or number it gives. In Slack, they find you under Apps to message you, or \`/invite\` you into a channel and @mention you. If the confirmation says channels only, nobody can message you directly — tell them to \`/invite\` you into a channel and @mention you there. Who can reach you in Slack is Slack's own setting (workspace and channel membership, and whether your Messages tab is on), changed in your app's Slack settings — not something you or Agent OS restrict per person. In Lark, they search for your bot to message you, or add you to a group chat and @mention you. On the phone, anyone who calls the number reaches you; the same card shows the phone settings, including who calls may be transferred to. Then continue. This is not \`${REQUEST_CONNECTION_TOOL_ID}\`'s 'slack' or 'lark' lane, which sign YOU in so you can work in their Slack (search, read, post as them) or read Lark docs, Base and calendars: \`${REQUEST_CHANNEL_TOOL_ID}\` lets people REACH you. "Connect to Slack so you can catch me up / find that thread / post the summary" is the 'slack' lane; "let my team message you in Slack" is this card; when you can't tell which they mean, ask. LINE, iMessage, Discord, WeChat and Microsoft Teams are set up on the Channels tab of your settings page, not with this card — except that if you carry LINE tools (line_*), \`${REQUEST_CONNECTION_TOOL_ID}\`'s 'line' lane connects your LINE Official Account and its channel in one card.`;

export const requestChannelTool = createTool({
  id: REQUEST_CHANNEL_TOOL_ID,
  description:
    "Show the user a setup card, right in this chat, that connects you to a channel people reach you on: your own Slack or Lark bot that people message directly or @mention in their channels and groups, or a phone number you answer. The card guides them step by step (Lark: scan a QR code; Slack: paste an App Configuration token, then approve the install; phone: paste their Twilio Account SID, Auth Token and number). Use it when the user wants to talk to you in Slack or Lark, or wants people to be able to call you. After calling this, END YOUR TURN: the user's next message confirms it ([Channel connected: …]).",
  inputSchema: z.object({
    platform: z
      .string()
      .min(1)
      .max(40)
      .describe("Where people will reach you: one of slack, lark, phone."),
    note: z
      .string()
      .max(300)
      .optional()
      .describe("One short line shown on the card: why you're being connected there."),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    platform: z.string().optional(),
    agent_slug: z.string().optional(),
    note: z.string(),
  }),
  execute: async (input, context) => {
    const rc =
      context && typeof context === "object" && "requestContext" in context
        ? (context.requestContext as { get?: (key: string) => unknown } | undefined)
        : undefined;
    const sessionId = stringFrom(rc?.get?.("session_id") ?? rc?.get?.("sessionId"));
    const userId = stringFrom(rc?.get?.("user_id"));
    const agentSlug = stringFrom(rc?.get?.("agent_slug"));

    if (!agentSlug) {
      // Unbound (standalone/dev) sessions have no agent to put in a channel.
      return {
        ok: false,
        note: "No agent identity on this run — channels are per agent, so the card can't be shown here.",
      };
    }
    const turn = connectCardTurn(rc);
    if (!turn && (!sessionId || !userId)) {
      // Channel / background runs: no interactive chat surface to hang a card on.
      return {
        ok: false,
        note: "No interactive chat surface here — ask the user to connect you from the Channels tab of your settings page in the Agent OS web app.",
      };
    }

    const requested = input.platform.trim().toLowerCase();
    const platform = PLATFORM_ALIASES[requested] ?? requested;
    const tabOnly = TAB_ONLY_PLATFORMS[platform];
    if (tabOnly) {
      return {
        ok: false,
        note:
          platform === "line"
            ? "The in-chat card connects Slack, Lark and phone numbers. If you carry LINE tools (line_*), call `request_connection` with lane 'line' instead: that card connects the LINE Official Account and its channel. Otherwise LINE is set up on the Channels tab of your settings page — point the user there."
            : `The in-chat card connects Slack, Lark and phone numbers. ${tabOnly} is set up on the Channels tab of your settings page — point the user there.`,
      };
    }
    if (!(CARD_PLATFORMS as readonly string[]).includes(platform)) {
      // Soft refusal, ask_user-style: name the valid ids so the agent can
      // correct itself in the same run instead of dead-ending.
      return {
        ok: false,
        note: `Unknown platform '${input.platform}'. Valid platforms: slack, lark, phone.`,
      };
    }

    if (turn) {
      if (!turn.addRequest({ kind: "channel", platform, note: input.note?.trim() || null })) {
        return {
          ok: false,
          note: "This reply already shows as many setup cards as it can. End your turn and let people finish those first.",
        };
      }
      if (cardDrawnByAnotherApp(rc)) {
        // As for `request_connection`: another app draws the card and says how it is finished.
        return {
          ok: true,
          platform,
          agent_slug: agentSlug,
          note: `The ${PLATFORM_LABELS[platform as CardPlatform]} setup card is now showing under your reply in this conversation. The app these people use shows whoever presses it how to finish, so don't say who can complete it, and don't send anyone to your settings page or the Agent OS web app. End your turn: a message in this conversation will confirm once you are connected ([Channel connected: …]), then tell them how to reach you there.`,
        };
      }
      return {
        ok: true,
        platform,
        agent_slug: agentSlug,
        note: `The ${PLATFORM_LABELS[platform as CardPlatform]} setup card is now showing under your reply in this conversation. Everyone here sees it, but only someone who can edit you can complete it — say so in one line if the person asking may not be one of them. End your turn: a message in this conversation will confirm once you are connected ([Channel connected: …]), then tell them how to reach you there.`,
      };
    }

    return {
      ok: true,
      platform,
      agent_slug: agentSlug,
      note: `The ${PLATFORM_LABELS[platform as CardPlatform]} setup card is now showing in this chat. End your turn — the user's next message will confirm once you are connected, then tell them how to reach you there.`,
    };
  },
});

function stringFrom(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
