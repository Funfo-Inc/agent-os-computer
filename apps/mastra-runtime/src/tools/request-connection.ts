import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { cardDrawnByAnotherApp, connectCardTurn } from "../agentos-turns.js";
import { LANE_LABELS, type ConnectionLaneId } from "./auth-requirements.js";

/**
 * `request_connection` — show the user an interactive connect card for one of
 * this agent's account connections (a connection lane), right in the chat.
 *
 * The tool itself does nothing but vouch: the workspace chat renders the card
 * from the call args (like `show_qr` / `browser_request_signin`), the card
 * embeds the lane's own connect UI (OAuth consent popup, credential paste, or
 * QR scan), and the lane's live status is the source of truth — no server
 * record, so an already-connected card collapses across reloads on its own.
 *
 * Two-turn pattern like `ask_user` (docs/plans/ask-user-tool.md): the agent
 * ENDS ITS TURN after calling, and the connection lands as the next user
 * message (`[Connected: …]`). A connect can sit unfinished across runtime
 * sleeps and redeploys — a suspended run cannot.
 *
 * Same surface gate as `ask_user`: channel runs (Lark/LINE inbound) have no
 * card UI, so without a chat session the tool refuses softly and the agent
 * points at the agent's Connections tab instead.
 *
 * An Agent OS group draws the card too, under the agent's reply. There the
 * tool has to say what it asked for, because a group message carries no tool
 * calls: the request goes on the turn (agentos-turns.ts `addRequest`), the
 * live card writes it with the reply, and the group renders the same card.
 * Only where the app says it draws them (`connectCardTurn`), so an agent
 * computer newer than the app never promises a card nobody sees.
 *
 * A conversation in another app (the client API) draws it as well, and there
 * the tool names nobody who may finish it (`cardDrawnByAnotherApp`): those
 * people have no Agent OS account, and their app tells whoever presses the
 * card how it is finished.
 *
 * Auto-attached (agents.ts) to every agent whose tools imply at least one
 * connection lane — no `tool_names` entry needed, so existing agents pick it
 * up on the next image rollout.
 */
export const REQUEST_CONNECTION_TOOL_ID = "request_connection";

/** Lanes the in-chat card can complete. `browser-credential` is deliberately
 * absent — website sign-ins have their own card (`browser_request_signin`). */
const CARD_LANES = (Object.keys(LANE_LABELS) as ConnectionLaneId[]).filter(
  (lane) => lane !== "browser-credential",
);

export const REQUEST_CONNECTION_SYSTEM_PROMPT = `Some tools act through an external account connected to YOU, one connection per service (its "lane"): 'gws' (Gmail, Calendar, Drive, Docs, Sheets), 'slack' (search, read and post in the user's own Slack, as them), 'github', 'gbp' (Google Business Profile reviews), 'google-ads', 'google-analytics' (Google Analytics reports and Search Console search data, read-only), 'freee' (receipt uploads), 'lark' (Lark docs, Base and calendars), 'funfo-pos', 'claude-code', 'exa', 'salesforce', 'aws', 'supabase', 'vercel', 'cloudflare' (Cloudflare Workers through \`wrangler\`), 'x' (post and read mentions on the account's own X developer app), 'facebook' (post on a Facebook Page through the customer's own Meta app; never a personal profile), 'instagram' (post on an Instagram professional account through the customer's own Meta app, read its comments and messages), 'meta-ads' (Facebook and Instagram ads through Meta's own ads server, with a token from the customer's own Meta app), 'linkedin' (post on the signed-in person's LinkedIn profile), 'youtube' (upload to and run the signed-in person's YouTube channel), 'tiktok' (post videos to the signed-in person's TikTok account), 'mf-expense' (Money Forward クラウド経費: expense lines, receipts, reports and approvals, as the signed-in person), 'line' (the LINE Official Account you run: connecting it also makes you reachable there). \`request_connection\` shows the connect card for one lane right in this chat — OAuth consent, credential paste, QR scan, or for Slack a short setup — so never send the user to a settings page when you can show the card. Use it when a tool fails with an authentication error or says a lane isn't connected, and when the user asks to connect an account ("connect my Slack and Gmail so you can …"). If you don't carry that service's tools yet (\`self_capabilities\` shows tools by lane, and its recipes show how the pre-built specialists set each service up), attach them with \`self_update\` FIRST and then call \`request_connection\` in the same turn — an explicit ask to connect a service is the user's agreement to attach that service's tools, nothing more. One card per lane; several in one turn is fine. After the cards, END YOUR TURN with at most a one-line note: each completed card sends a message (\`[Connected: …]\`), and that turn has the new tools — continue the original task then. Not for website passwords (\`browser_request_signin\` is that card), and not for letting people message you in Slack or Lark — that is a channel, \`request_channel\`: the 'slack' and 'lark' lanes here make YOU work in their Slack or Lark, a channel makes you reachable there. A dedicated in-chat auth flow you carry (\`lark_auth_setup\`'s QR walkthrough, \`gbp_auth_setup\`) may be used instead where its guidance says so. For 'facebook' the person first makes their own Meta app: follow the \`facebook-setup\` skill, which says which steps they need (only a fresh token when they already have the app), and show the card at its last step. For 'instagram' the person likewise makes their own Meta app first: follow the \`instagram-setup\` skill (only a fresh token when the connection stopped working), and show the card at its token step. For 'meta-ads' the person first adds the ads use case to their own Meta app and makes a token: follow the \`meta-ads-setup\` skill, which says which steps they need (only a new token when they already have the app), and show the card at its token step. For 'google-ads' the agent computer needs its own Google Cloud project first: when the tool says there is none, walk them through setting it up with the \`google-ads-setup\` skill and show the card at the step it says. For 'google-analytics' the agent computer needs its own Google Cloud project first: when the tool says there is none, walk them through setting it up with the \`google-app-setup\` skill and show the card at the step it says. For 'gws' the card is usually all it takes; only when \`gws_pull_token\` says the agent computer needs its own Google Cloud project first (the Mac app), or the person asks to set up or add a Google Cloud project for Google Workspace, walk them through it with the \`google-app-setup\` skill and show the card at the step it says. If the tool reports it is unavailable (no chat surface here), tell the user to connect from the agent's Connections tab.`;

export const requestConnectionTool = createTool({
  id: REQUEST_CONNECTION_TOOL_ID,
  description:
    "Show the user an interactive connect card for one of this agent's account connections (a connection lane), right in this chat — OAuth consent, credential paste, QR scan, or Slack's short setup, completed without leaving the conversation. Use when a tool needs an account that isn't connected yet (authentication errors) or the user asks to connect one (\"connect my Slack\", \"hook up Gmail\") — attach the service's tools with self_update first if you don't carry them. After calling this, END YOUR TURN: the user's next message confirms the connection ([Connected: …]), then continue the task.",
  inputSchema: z.object({
    lane: z
      .string()
      .min(1)
      .max(40)
      .describe(
        `Connection lane id: one of ${CARD_LANES.join(", ")}. Tool descriptions and auth errors name the lane a tool depends on.`,
      ),
    note: z
      .string()
      .max(300)
      .optional()
      .describe("One short line shown on the card: what you need this connection for."),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    lane: z.string().optional(),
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
      // Unbound (standalone/dev) sessions have no per-agent connection to manage.
      return {
        ok: false,
        note: "No agent identity on this run — connections are per agent, so the card can't be shown here.",
      };
    }
    const turn = connectCardTurn(rc);
    if (!turn && (!sessionId || !userId)) {
      // Channel / system runs: no interactive chat surface to hang a card on.
      return {
        ok: false,
        note: "No interactive chat surface here — ask the user to connect from the agent's Connections tab instead.",
      };
    }

    const lane = input.lane.trim();
    if (lane === "browser-credential") {
      return {
        ok: false,
        note: "Website sign-ins have their own secure card — call `browser_request_signin` instead.",
      };
    }
    if (!(CARD_LANES as string[]).includes(lane)) {
      // Soft refusal, ask_user-style: name the valid ids so the agent can
      // correct itself in the same run instead of dead-ending.
      return {
        ok: false,
        note: `Unknown connection lane '${lane}'. Valid lanes: ${CARD_LANES.join(", ")}. If none fits, ask the user to connect from the agent's Connections tab.`,
      };
    }

    if (turn) {
      if (!turn.addRequest({ kind: "connection", lane, note: input.note?.trim() || null })) {
        return {
          ok: false,
          note: "This reply already shows as many connect cards as it can. End your turn and let people finish those first.",
        };
      }
      if (cardDrawnByAnotherApp(rc)) {
        // Another app draws this card, for people with no Agent OS account.
        // Who finishes it is that app's to say when the card is pressed.
        return {
          ok: true,
          lane,
          agent_slug: agentSlug,
          note: `The ${LANE_LABELS[lane as ConnectionLaneId]} connect card is now showing under your reply in this conversation. The app these people use shows whoever presses it how to finish, so don't say who can complete it, and don't send anyone to your page or the Agent OS web app. End your turn: a message in this conversation will confirm once it is connected ([Connected: …]), then continue the task.`,
        };
      }
      return {
        ok: true,
        lane,
        agent_slug: agentSlug,
        note: `The ${LANE_LABELS[lane as ConnectionLaneId]} connect card is now showing under your reply in this conversation. Everyone here sees it, but only someone who manages you (your owner, or an agent computer owner or admin when you are shared with everyone) can complete it — say so in one line if the person asking may not be one of them. End your turn: a message in this conversation will confirm once it is connected ([Connected: …]), then continue the task.`,
      };
    }

    return {
      ok: true,
      lane,
      agent_slug: agentSlug,
      note: `The ${LANE_LABELS[lane as ConnectionLaneId]} connect card is now showing in this chat. End your turn — the user's next message will confirm once it is connected, then continue the task.`,
    };
  },
});

function stringFrom(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
