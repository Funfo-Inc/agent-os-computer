import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { callAgentOsApi } from "../tool-http.js";
import { describeError, isRecord, readJson } from "./common.js";

export const SEND_EMAIL_TOOL_ID = "send_email";
// The platform email service rejects emails with more than 50 recipients
// across to/cc/bcc; checked here for a faster, clearer error.
const MAX_RECIPIENTS = 50;

export const SEND_EMAIL_SYSTEM_PROMPT = [
  "Email sending:",
  "1. Only send email when the user explicitly asks for one (or a skill/workflow step requires it).",
  "2. Before sending, state the recipient(s) and subject so the user can object; never guess an address.",
  "3. Email is one-shot — it cannot be edited or recalled after `send_email` returns, so finalize the body first.",
  "4. Replies to sent emails do NOT come back to you; include any needed contact instructions in the body.",
  "5. Mail is sent from the agent computer's shared sender address; use reply_to when responses should reach the user.",
].join("\n");

const emailAddress = z
  .string()
  .email()
  .describe("A plain email address, e.g. user@example.com.");

export const sendEmailTool = createTool({
  id: SEND_EMAIL_TOOL_ID,
  description:
    "Send an email through this agent computer's email service. One-shot: sent mail cannot be edited or recalled, and replies are not delivered back to the agent.",
  inputSchema: z.object({
    to: z.array(emailAddress).min(1).describe("Recipient email addresses."),
    subject: z.string().min(1).describe("Email subject line."),
    text: z.string().min(1).describe("Plain-text body. Always provide this even when html is set (it is the fallback for text-only clients)."),
    html: z
      .string()
      .optional()
      .describe("Optional HTML body rendered by mail clients that support it."),
    cc: z.array(emailAddress).optional().describe("CC addresses."),
    bcc: z.array(emailAddress).optional().describe("BCC addresses."),
    reply_to: emailAddress
      .optional()
      .describe("Address replies should go to (e.g. the requesting user); without it replies go to the shared sender address."),
  }),
  outputSchema: z.object({
    id: z.string().describe("Provider message id for delivery lookups."),
    from: z.string(),
    to: z.array(z.string()),
    subject: z.string(),
  }),
  execute: async (input, context) => {
    const env = loadEnv();
    const apiUrl = env.agentOsApiUrl;
    if (!apiUrl) {
      throw new Error(
        "send_email is not configured: APP_URL is not set. Redeploy the runtime with the current provisioning.",
      );
    }

    const recipientCount =
      input.to.length + (input.cc?.length ?? 0) + (input.bcc?.length ?? 0);
    if (recipientCount > MAX_RECIPIENTS) {
      throw new Error(
        `Too many recipients (${recipientCount}); at most ${MAX_RECIPIENTS} are allowed across to/cc/bcc.`,
      );
    }

    const agentSlug = (context?.agent?.agentId as string | undefined) ?? null;

    const response = await callAgentOsApi(`${apiUrl}/api/runtime/email/send`, env.gatewaySecret, {
      tenantId: env.tenantId,
      agentSlug,
      to: input.to,
      subject: input.subject,
      text: input.text,
      ...(input.html ? { html: input.html } : {}),
      ...(input.cc?.length ? { cc: input.cc } : {}),
      ...(input.bcc?.length ? { bcc: input.bcc } : {}),
      ...(input.reply_to ? { replyTo: input.reply_to } : {}),
    });
    const body = await readJson(response);
    if (!response.ok) {
      throw new Error(
        `send_email failed (HTTP ${response.status}): ${describeError(body)}`,
      );
    }
    if (!isRecord(body) || typeof body.id !== "string" || typeof body.from !== "string") {
      throw new Error("send_email got an unexpected response from the email service.");
    }

    return {
      id: body.id,
      from: body.from,
      to: input.to,
      subject: input.subject,
    };
  },
});
