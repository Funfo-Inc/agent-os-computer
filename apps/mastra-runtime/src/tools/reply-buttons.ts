/** `reply_buttons`: link buttons under the agent's reply in a messaging channel. */

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { getLiveAgent } from "../live-agents.js";
import {
  attachReplyButtons,
  channelTurn,
  MAX_REPLY_BUTTONS,
  MAX_REPLY_BUTTON_LABEL,
  normalizeReplyButton,
  replyButtonsMessage,
  type ReplyButton,
} from "../reply-buttons.js";
import { currentAgentSlug } from "./agent-admin.js";

export const REPLY_BUTTONS_TOOL_ID = "reply_buttons";

/** The slice of a live channel adapter a private send needs. */
type DmAdapter = {
  openDM?: (userId: string) => Promise<string>;
  postMessage?: (threadId: string, message: unknown) => Promise<unknown>;
};

type ChannelAgent = {
  getChannels?: () => { adapters?: Record<string, DmAdapter | undefined> } | undefined;
};

export const replyButtonsTool = createTool({
  id: REPLY_BUTTONS_TOOL_ID,
  description:
    `Show links as tappable buttons under your reply in this chat, instead of pasting URLs into the text. Use it for anything the sender should open: something you created or found (a document, record, report, page, booking), a sign-in or approval page, a form. Up to ${MAX_REPLY_BUTTONS} buttons per reply; labels are short (max ${MAX_REPLY_BUTTON_LABEL} characters) and in the sender's language, saying what opens ("Open the report", "Sign in to freee"). Only full http(s) URLs you actually have — from a tool result or the conversation — never a guessed one. The buttons appear under your final reply, so refer to them in a few words ("tap the button below") rather than repeating the URL. Set \`private\` for a link meant only for the sender (their own sign-in or account page): in a group it goes to their direct messages instead of the group.`,
  inputSchema: z.object({
    buttons: z
      .array(
        z.object({
          label: z.string().describe("What tapping opens, in the sender's language. Short."),
          url: z.string().describe("The full http(s) URL to open."),
        }),
      )
      .min(1)
      .max(MAX_REPLY_BUTTONS),
    private: z
      .boolean()
      .optional()
      .describe("Only the sender should see these (their own sign-in/account link). In a group they go to the sender's direct messages."),
    note: z
      .string()
      .optional()
      .describe("Private sends only: one short line shown above the buttons in the direct message, since it arrives outside this conversation."),
  }),
  outputSchema: z.object({
    delivered: z.enum(["under_reply", "direct_message", "none"]),
    attached: z.number(),
    note: z.string(),
  }),
  execute: async (input, context) => {
    const requestContext = context?.requestContext;
    const turn = channelTurn(requestContext);
    if (!turn) {
      return {
        delivered: "none" as const,
        attached: 0,
        note: "Buttons only exist in messaging channels. Put the links in your reply as markdown links instead.",
      };
    }

    const buttons: ReplyButton[] = [];
    const problems: string[] = [];
    for (const raw of input.buttons) {
      const button = normalizeReplyButton(raw);
      if ("error" in button) problems.push(`"${raw.label}": ${button.error}`);
      else buttons.push(button);
    }
    if (problems.length > 0) {
      throw new Error(`${REPLY_BUTTONS_TOOL_ID}: nothing was attached — fix these and call again: ${problems.join("; ")}`);
    }

    if (input.private && !turn.isDM) {
      const slug = currentAgentSlug(context);
      const adapter = slug ? (getLiveAgent(slug) as ChannelAgent | undefined)?.getChannels?.()?.adapters?.[turn.platform] : undefined;
      if (!turn.userId || typeof adapter?.openDM !== "function" || typeof adapter.postMessage !== "function") {
        throw new Error(
          `${REPLY_BUTTONS_TOOL_ID}: this channel can't send the sender a private message. Don't post a private link in the group — ask them to message you directly and send it there.`,
        );
      }
      const note = input.note?.replace(/\s+/g, " ").trim().slice(0, 200) || null;
      const dm = await adapter.openDM(turn.userId);
      await adapter.postMessage(dm, replyButtonsMessage(buttons, note));
      return {
        delivered: "direct_message" as const,
        attached: buttons.length,
        note: "Sent to the sender's direct messages, not the group. Tell the group in a few words that you messaged them privately.",
      };
    }

    const result = attachReplyButtons(requestContext, buttons);
    const attached = result?.attached.length ?? 0;
    const skipped = result?.skipped.length ?? 0;
    return {
      delivered: attached > 0 ? ("under_reply" as const) : ("none" as const),
      attached,
      note:
        (attached > 0
          ? "These appear as buttons under your final reply. Refer to them in a few words; don't paste the URLs."
          : "Nothing new was attached.") +
        (skipped > 0
          ? ` ${skipped} skipped: already attached, or over the ${MAX_REPLY_BUTTONS}-button limit for one reply.`
          : ""),
    };
  },
});
