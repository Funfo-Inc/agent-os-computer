/**
 * `browser_link`: a button under a chat-app reply that opens the agent's
 * browser live, for this conversation, in Agent OS.
 *
 * In Slack, Lark, LINE or Teams nobody sees the agent's browser, and a
 * screenshot per step fills the chat with pictures that are stale the moment
 * they arrive. The Browser tab beside a web chat already shows the browser
 * live (browser-takeover.ts, `runBrowserWatch`), with the tabs the agent has
 * open in that conversation and the person's own hands in it. A chat-app
 * conversation has the same kind of chat: its memory thread is mirrored into
 * the web app under the same id (channel-mirror.ts), and the browser keeps
 * one set of tabs per memory thread (browser-thread-tabs.ts). So the link is
 * `<app>/app/browser/<thread>`: a page with just that browser, which works on
 * a phone too.
 *
 * Nothing is minted here. Opening the link needs a sign-in, and the page
 * shows the browser only to a member who may open that conversation in the
 * web app, which for a chat-app conversation is a member who may run the
 * agent (src/lib/chat/session-access.ts). The link is the conversation's
 * address, not a key.
 *
 * Not offered to visitors on a public address (visitor-turn.ts): they cannot
 * sign in, and the agent's browser holds the owner's sign-ins. Not on a
 * person's own computer either: its address there is that computer's own,
 * which a phone cannot open, and the Agent OS app already shows the browser
 * beside the chat.
 */
import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { attachesReplyFiles } from "../client-files.js";
import { loadEnv } from "../config.js";
import { attachReplyButtons, channelTurn, normalizeReplyButton } from "../reply-buttons.js";
import { toolCallThreadId } from "./browser-thread-tabs.js";

export const BROWSER_LINK_TOOL_ID = "browser_link";

/** The web app's page for one conversation's browser (src/app/app/browser/[threadId]). */
export function browserLinkPath(threadId: string): string {
  return `/app/browser/${encodeURIComponent(threadId)}`;
}

const NOT_HERE =
  "There is no link to your browser here. Say in words what the page shows; send a screenshot (`browser_screenshot`) only if the person asks for a picture.";

export const browserLinkTool = createTool({
  id: BROWSER_LINK_TOOL_ID,
  description:
    "In a chat app (Slack, Lark, LINE, Teams and the like), put a button under your reply that opens your browser live, as it is in this conversation: the person watches what you do, and can click and type in it themselves, for a sign-in or a step you cannot do. Call it once in a turn where you browsed, instead of sending screenshots. Members of this agent computer open it after signing in; nobody else can.",
  inputSchema: z.object({
    buttonLabel: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .describe("The button under your reply, in the sender's language, saying what opens (\"Open the browser\")."),
  }),
  outputSchema: z.discriminatedUnion("linked", [
    z.object({ linked: z.literal(true), url: z.string(), buttonAttached: z.boolean(), note: z.string() }),
    z.object({ linked: z.literal(false), note: z.string() }),
  ]),
  execute: async ({ buttonLabel }, context) => {
    const requestContext = context?.requestContext;
    if (!channelTurn(requestContext)) {
      return {
        linked: false as const,
        note: "This link is for chat apps. In Agent OS the Browser tab beside the chat already shows your browser live: tell the person it is open there.",
      };
    }
    const env = loadEnv();
    const base = env.agentOsApiUrl?.replace(/\/+$/, "") ?? "";
    // Another app's conversation (client-files.ts): its people are not members.
    if (env.edition === "local" || !base || attachesReplyFiles(requestContext)) {
      return { linked: false as const, note: NOT_HERE };
    }
    const threadId = toolCallThreadId(context);
    if (!threadId) return { linked: false as const, note: NOT_HERE };
    const url = `${base}${browserLinkPath(threadId)}`;
    const button = normalizeReplyButton({ label: buttonLabel, url });
    const attached = "error" in button ? null : attachReplyButtons(requestContext, [button]);
    const buttonAttached = (attached?.attached.length ?? 0) > 0;
    const who =
      "Members of this agent computer open it after signing in. It shows the tabs you have open in this conversation, live.";
    return {
      linked: true as const,
      url,
      buttonAttached,
      note: buttonAttached
        ? `The button appears under your reply. Point to it in a sentence; don't paste the URL, and don't send screenshots unless asked. ${who}`
        : `Put this URL in your reply as a link. ${who}`,
    };
  },
});
