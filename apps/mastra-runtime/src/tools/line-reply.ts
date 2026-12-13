import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import {
  buttonSchema,
  lineValidationProblem,
  MAX_QUICK_REPLIES,
  messageSchema,
  toLineMessage,
  withQuickReply,
  type LineMessageObject,
} from "../line-messages.js";
import { queueReplyExtras } from "../line-reply-extras.js";
import { callingAgentSlug, channelAccessToken } from "./line.js";
import { withUploadedImages } from "./line-media.js";

export const LINE_REPLY_BUTTONS_TOOL_ID = "line_reply_buttons";

/** Extra objects beside the reply's own text: LINE takes 5 per reply. */
const MAX_EXTRA_MESSAGES = 4;

export const LINE_REPLY_SYSTEM_PROMPT = [
  "Tap buttons and cards on LINE:",
  "1. While you answer someone on LINE, `line_reply_buttons` adds tap buttons under your reply, and can add a card, an image or a sticker after it. Call it before you write the reply; then write the reply as usual. Calling it again replaces what you queued.",
  "2. Offer buttons when the person is choosing between a few clear options (a plan, a time, yes or no). A plain button sends its text as the person's own message, so you answer it like anything they type. Keep labels short, at most 20 characters.",
  "3. Use `url` for a link, `pick` for a date or time, and `data` for a choice you want back without the person typing it; it reaches you as `[Tapped: ...]`.",
  "4. It only shapes your reply to the person you're talking to. It can't message anyone else.",
].join("\n");

type ChannelContext = { platform?: unknown; threadId?: unknown };

function lineThreadOf(context: unknown): string | null {
  const requestContext = (context as { requestContext?: { get?: (key: string) => unknown } } | undefined)
    ?.requestContext;
  const channel = requestContext?.get?.("channel") as ChannelContext | undefined;
  if (!channel || channel.platform !== "line" || typeof channel.threadId !== "string") return null;
  return channel.threadId;
}

export const lineReplyButtonsTool = createTool({
  id: LINE_REPLY_BUTTONS_TOOL_ID,
  description:
    "While answering someone on LINE: add tap buttons under your next reply, and optionally a card, image or sticker after it. Only shapes the reply to the person you're talking to. Call before writing the reply.",
  inputSchema: z.object({
    buttons: z
      .array(buttonSchema)
      .max(MAX_QUICK_REPLIES)
      .optional()
      .describe(`Tap buttons shown under the reply, up to ${MAX_QUICK_REPLIES}. They disappear once the person taps one or writes.`),
    messages: z
      .array(messageSchema)
      .max(MAX_EXTRA_MESSAGES)
      .optional()
      .describe(`Sent after your reply's text, up to ${MAX_EXTRA_MESSAGES}: a \`card\`, \`flex\`, \`image\` or \`sticker\`.`),
  }),
  outputSchema: z.object({
    queued: z.boolean(),
    buttons: z.number(),
    messages: z.number(),
    note: z.string(),
  }),
  execute: async (input, context) => {
    const threadId = lineThreadOf(context);
    if (!threadId) {
      throw new Error(
        `${LINE_REPLY_BUTTONS_TOOL_ID} only works while you are answering someone on LINE. To message LINE followers from here, use \`line_push\`.`,
      );
    }
    const agentSlug = callingAgentSlug(context, LINE_REPLY_BUTTONS_TOOL_ID);
    const token = channelAccessToken(agentSlug);
    const buttons = input.buttons ?? [];
    const extras = input.messages ?? [];
    if (buttons.length === 0 && extras.length === 0) {
      throw new Error(`${LINE_REPLY_BUTTONS_TOOL_ID} needs buttons, messages, or both.`);
    }

    const resolved = await withUploadedImages(extras, context, LINE_REPLY_BUTTONS_TOOL_ID);
    let built: LineMessageObject[];
    let probe: LineMessageObject[];
    try {
      built = resolved.map(toLineMessage);
      // Buttons sit on the last message LINE gets; a stand-in for the reply's
      // own text lets LINE check them before the reply exists.
      probe = withQuickReply([...built, { type: "text", text: "." }], buttons);
    } catch (error) {
      throw new Error(`${LINE_REPLY_BUTTONS_TOOL_ID}: ${error instanceof Error ? error.message : String(error)}`);
    }
    const problem = await lineValidationProblem(token, "reply", probe);
    if (problem) {
      throw new Error(`${LINE_REPLY_BUTTONS_TOOL_ID}: LINE would refuse this: ${problem}`);
    }

    queueReplyExtras(agentSlug, threadId, { messages: built, buttons });
    return {
      queued: true,
      buttons: buttons.length,
      messages: built.length,
      note: "Queued for your next reply in this chat. Write the reply as usual.",
    };
  },
});
