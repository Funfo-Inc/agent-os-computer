import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { attachReplyButtons, channelTurn, normalizeReplyButton } from "../reply-buttons.js";

/**
 * `show_qr` surfaces a URL to the user as a scannable QR code (plus a tap-able
 * link) in the chat UI. The rendering happens entirely UI-side from the
 * tool-call arguments (see `CopilotShowQrCard` in the control plane), so the
 * tool body is just an acknowledgement.
 *
 * Why this exists: verification / device-login links arrive as plain text from
 * a tool result, with no card to hang a QR on. Without this tool the model
 * falls back to generating a QR PNG into the workspace and embedding it —
 * which the chat cannot render ("Image blocked") — or pasting a raw URL.
 * `show_qr` is the SINGLE, canonical way any agent displays a scannable link
 * (Lark config, user login, scope grant, or anything else). Nothing else
 * auto-renders a QR, so the agent must call this whenever a URL needs showing.
 */
export const SHOW_QR_TOOL_ID = "show_qr";

export const SHOW_QR_SYSTEM_PROMPT = `When you need the user to open or scan a URL — a verification/authorization link, a device-login link, or any link best opened on a phone — call \`show_qr\` with that \`url\`. Agent OS renders it as a scannable QR code plus a tap-able link in the chat. NEVER generate a QR image file and embed it (the chat cannot display workspace images — it shows "Image blocked"), never draw an ASCII/text QR, and do not paste a long raw URL yourself. Pass the optional \`caption\` to say what the user is authorizing (e.g. "Authorize contact lookup") and \`code\` when the link carries a user/device code the user should confirm.`;

export const showQrTool = createTool({
  id: SHOW_QR_TOOL_ID,
  description:
    "Display a URL to the user as a scannable QR code (and a tap-able link) in the chat. Use for verification/authorization or device-login links, or any link the user should open on their phone. Do NOT embed a QR image file or paste a raw URL — call this instead.",
  inputSchema: z.object({
    url: z.string().describe("The URL to encode as a QR and show as a tap-able link."),
    caption: z
      .string()
      .optional()
      .describe('Short label for what this link does, shown above the QR (e.g. "Authorize contact lookup").'),
    code: z
      .string()
      .optional()
      .describe("A user/device code carried by the link, shown under the QR for the user to confirm."),
  }),
  outputSchema: z.object({
    shown: z.boolean(),
    url: z.string(),
    note: z.string().optional(),
  }),
  execute: async (input, context) => {
    // A messaging channel has no QR card: the call args never reach the chat,
    // so the link used to vanish while the model believed it was shown. There
    // it becomes a button under the reply (reply-buttons.ts) — in a phone chat
    // a tap is what the QR stood in for anyway.
    const requestContext = context?.requestContext;
    if (channelTurn(requestContext)) {
      const host = (() => {
        try {
          return new URL(input.url).host;
        } catch {
          return "";
        }
      })();
      const button = normalizeReplyButton({ label: input.caption?.trim() || `🔗 ${host}`, url: input.url });
      if ("error" in button) {
        return { shown: false, url: input.url, note: `Not shown: ${button.error}. Put the link in your reply instead.` };
      }
      attachReplyButtons(requestContext, [button]);
      return {
        shown: true,
        url: input.url,
        note: `In this chat the link appears as a button under your reply (there is no QR here) — refer to it in a few words, don't paste the URL.${
          input.code ? ` Include the code ${input.code} in your reply so the sender can confirm it.` : ""
        }`,
      };
    }
    // The QR is rendered UI-side from the tool-call arguments; nothing to do
    // here but acknowledge so the agentic loop continues with a closing message.
    return { shown: true, url: input.url };
  },
});
