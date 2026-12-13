import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { chunkLineText, lineSecretKeys } from "../line-adapter.js";
import { LineSendError, lineSend } from "../line-api.js";
import {
  buttonSchema,
  lineValidationProblem,
  MAX_QUICK_REPLIES,
  messageSchema,
  toLineMessage,
  withQuickReply,
  type LineMessageObject,
} from "../line-messages.js";
import { noteLineCountedSend } from "../line-quota.js";
import { withUploadedImages } from "./line-media.js";
import { listLineFollowers, resolveLineRecipients } from "../line-followers.js";
import { callAgentOsApi } from "../tool-http.js";
import { describeError, isRecord, readJson } from "./common.js";

export const LINE_NOTIFY_TOOL_ID = "line_notify";
export const LINE_FOLLOWERS_TOOL_ID = "line_followers";
export const LINE_PUSH_TOOL_ID = "line_push";

// LINE rejects text messages over 5000 chars and calls with more than 5
// message objects; long notifications are chunked accordingly.
const MESSAGES_PER_CALL = 5;
// Multicast's own ceiling on recipients per call. The control plane caps a
// single `line_push` at the same number, so this batches at most once — it is
// here so the two limits can't drift apart silently.
const MULTICAST_RECIPIENTS_PER_CALL = 500;

export const LINE_NOTIFY_SYSTEM_PROMPT = [
  "LINE notifications:",
  "1. Only send a LINE notification when the user explicitly asks for one (or a skill/workflow step requires it).",
  "2. The recipient must be a member of this agent computer who has already linked their LINE account to this agent; if they haven't, `line_notify` fails with instructions to share with them.",
  "3. Before sending, state the recipient so the user can object; never guess an email address.",
  "4. Notifications are one-shot pushes — they cannot be edited or recalled, and replies arrive as normal chat messages in the recipient's LINE conversation with this agent, not as tool results.",
  "5. LINE renders plain text only: no markdown, keep it short and scannable.",
].join("\n");

export const lineNotifyTool = createTool({
  id: LINE_NOTIFY_TOOL_ID,
  description:
    "Send a LINE direct message to an agent computer member who has linked their LINE account to this agent. One-shot push notification: it cannot be edited or recalled.",
  inputSchema: z.object({
    to: z
      .string()
      .email()
      .describe("The agent computer member's email address (used to look up their linked LINE account)."),
    text: z.string().min(1).describe("Plain-text message body. LINE does not render markdown."),
  }),
  outputSchema: z.object({
    delivered: z.boolean(),
    recipient: z.string().describe("Display name of the member the notification went to."),
  }),
  execute: async (input, context) => {
    const env = loadEnv();
    const apiUrl = env.agentOsApiUrl;
    if (!apiUrl) {
      throw new Error(
        "line_notify is not configured: APP_URL is not set. Redeploy the runtime with the current provisioning.",
      );
    }

    const agentSlug = callingAgentSlug(context, LINE_NOTIFY_TOOL_ID);
    // The push goes out with THIS agent's channel token (the recipient linked
    // to this agent's bot specifically); the control plane only resolves the
    // recipient and writes the audit row.
    const accessToken = channelAccessToken(agentSlug);
    // Before resolving — resolution is what writes the audit row.
    const chunks = sendableChunks(input.text, LINE_NOTIFY_TOOL_ID);

    const response = await callAgentOsApi(`${apiUrl}/api/runtime/line/notify`, env.gatewaySecret, {
      tenantId: env.tenantId,
      agentSlug,
      toEmail: input.to,
      textLength: input.text.length,
    });
    const body = await readJson(response);
    if (!response.ok) {
      throw new Error(`line_notify failed (HTTP ${response.status}): ${describeError(body)}`);
    }
    if (!isRecord(body) || typeof body.lineUserId !== "string") {
      throw new Error("line_notify got an unexpected response from the Agent OS API.");
    }
    const recipient =
      typeof body.displayName === "string" && body.displayName ? body.displayName : input.to;

    for (let start = 0; start < chunks.length; start += MESSAGES_PER_CALL) {
      const batch = chunks.slice(start, start + MESSAGES_PER_CALL);
      await countedSend(LINE_NOTIFY_TOOL_ID, agentSlug, accessToken, "/v2/bot/message/push", {
        to: body.lineUserId,
        messages: batch.map((chunk) => ({ type: "text", text: chunk })),
      });
    }

    return { delivered: true, recipient };
  },
});

export const LINE_FOLLOWERS_SYSTEM_PROMPT = [
  "LINE Official Account followers:",
  "1. `line_followers` lists the people this agent's LINE Official Account can message: everyone who added it, plus anyone who has written to it. `line_push` sends them a direct message, addressed by the `ref` from that list.",
  "2. These people are NOT agent computer members. For a member who paired their LINE account, prefer `line_notify` — it addresses them by email and needs no lookup.",
  "3. Say who you are about to message and how many people, and get the user's go-ahead before sending. `all: true` reaches every follower at once — never use it on your own initiative.",
  "4. Pushes are one-shot: they cannot be edited or recalled, they cost the Official Account's monthly message quota, and replies arrive as normal chat messages in each person's LINE conversation with this agent, not as tool results.",
  "5. LINE renders no markdown: keep text short and scannable. Besides `text`, `line_push` takes `messages` (a `card` with up to 4 buttons, raw `flex`, an `image` by link or workspace path, a `sticker`) and `buttons` (tap buttons under the last message). LINE checks them before anything is sent.",
  "6. The roster only holds people this bot has met. Someone who added the Official Account before it was connected here appears the first time they write to it.",
].join("\n");

export const lineFollowersTool = createTool({
  id: LINE_FOLLOWERS_TOOL_ID,
  description:
    "List the people this agent's LINE Official Account can send a direct message to — everyone who added it, plus anyone who has written to it. Returns a `ref` per person for `line_push`.",
  inputSchema: z.object({
    includeBlocked: z
      .boolean()
      .optional()
      .describe(
        "Also list people who removed or blocked the Official Account. They cannot be messaged; use this only to explain why someone is unreachable.",
      ),
  }),
  outputSchema: z.object({
    followers: z.array(
      z.object({
        ref: z.string().describe("Pass to line_push to message this person."),
        name: z.string().nullable().describe("Their LINE display name, when readable."),
        status: z.string(),
        member: z
          .string()
          .nullable()
          .describe("Agent computer member email, when this person also paired as a member."),
        followedAt: z.string().nullable(),
        lastSeenAt: z.string().nullable().describe("When they last wrote to this agent."),
      }),
    ),
    total: z.number(),
    note: z.string().nullable(),
  }),
  execute: async (input, context) => {
    const agentSlug = callingAgentSlug(context, LINE_FOLLOWERS_TOOL_ID);
    // Reading the roster needs no channel token — but an agent with no LINE
    // channel has no Official Account, and saying so beats an empty list.
    channelAccessToken(agentSlug);

    const { followers, total, truncated } = await listLineFollowers(agentSlug, {
      includeBlocked: input.includeBlocked === true,
    });
    return {
      followers,
      total,
      note: truncated
        ? `Showing the ${followers.length} most recently active of ${total} people.`
        : null,
    };
  },
});

export const linePushTool = createTool({
  id: LINE_PUSH_TOOL_ID,
  description:
    "Send a LINE direct message to one or more of this agent's Official Account followers, addressed by `ref` from `line_followers` (or `all: true` for every follower). One-shot push: it cannot be edited or recalled.",
  inputSchema: z.object({
    refs: z
      .array(z.string())
      .optional()
      .describe("Follower refs from `line_followers`. Leave unset when using `all`."),
    all: z
      .boolean()
      .optional()
      .describe(
        "Send to every follower of this agent's Official Account. Only with the user's explicit go-ahead.",
      ),
    text: z
      .string()
      .optional()
      .describe("Plain-text message body. LINE does not render markdown. Optional when `messages` carries the content."),
    messages: z
      .array(messageSchema)
      .max(5)
      .optional()
      .describe("Sent after `text`, up to 5: a `card` (title, text, picture, up to 4 buttons), raw `flex`, an `image` or a `sticker`."),
    buttons: z
      .array(buttonSchema)
      .max(MAX_QUICK_REPLIES)
      .optional()
      .describe(`Tap buttons under the last message, up to ${MAX_QUICK_REPLIES}.`),
  }),
  outputSchema: z.object({
    delivered: z.number().describe("How many people the message went to."),
    recipients: z.array(z.string()).describe("Display names (or refs) of who received it."),
    skipped: z.array(z.object({ ref: z.string(), reason: z.string() })),
    note: z.string().nullable(),
  }),
  execute: async (input, context) => {
    const agentSlug = callingAgentSlug(context, LINE_PUSH_TOOL_ID);
    const accessToken = channelAccessToken(agentSlug);
    // Built and checked by LINE before resolving: resolution is what writes
    // the audit rows, and a send LINE would refuse must not be audited.
    const all = input.all === true;
    const refs = input.refs ?? [];
    const hasRefs = refs.length > 0;
    // Both, or neither, is an ambiguous intent — and "message everyone" is the
    // wrong thing to guess at.
    if (all === hasRefs) {
      throw new Error(
        "line_push needs either refs (from line_followers) or all: true — not both, and not neither.",
      );
    }

    const outgoing = await buildPushMessages(input, context, accessToken);

    const resolved = await resolveLineRecipients(
      agentSlug,
      all ? { all: true } : { refs },
      input.text?.length ?? 0,
    );
    if (resolved.recipients.length === 0) {
      const why = resolved.skipped.map((entry) => `${entry.ref}: ${entry.reason}`).join("; ");
      throw new Error(
        why
          ? `line_push had nobody to send to — ${why}`
          : "line_push had nobody to send to: this agent's Official Account has no reachable followers yet. People appear in the roster once they add it or write to it.",
      );
    }

    // Multicast takes up to 500 recipients and 5 message objects per call, so
    // both dimensions are batched. LINE silently drops recipients who are no
    // longer reachable rather than failing the call.
    const ids = resolved.recipients.map((recipient) => recipient.lineUserId);
    for (let idStart = 0; idStart < ids.length; idStart += MULTICAST_RECIPIENTS_PER_CALL) {
      const audience = ids.slice(idStart, idStart + MULTICAST_RECIPIENTS_PER_CALL);
      for (let start = 0; start < outgoing.length; start += MESSAGES_PER_CALL) {
        const batch = outgoing.slice(start, start + MESSAGES_PER_CALL);
        await countedSend(LINE_PUSH_TOOL_ID, agentSlug, accessToken, "/v2/bot/message/multicast", {
          to: audience,
          messages: batch,
        });
      }
    }

    return {
      delivered: resolved.recipients.length,
      recipients: resolved.recipients.map((recipient) => recipient.name || recipient.ref),
      skipped: resolved.skipped,
      note: resolved.truncated
        ? `More followers matched than one send allows: the message went to the ${resolved.maxRecipients} most recently active. Target the rest by ref.`
        : null,
    };
  },
});

/**
 * What `line_push` sends: the text in chunks, then the rich messages, with the
 * tap buttons on the last one, checked by LINE's validate endpoint first.
 */
async function buildPushMessages(
  input: { text?: string; messages?: Parameters<typeof withUploadedImages>[0]; buttons?: Parameters<typeof withQuickReply>[1] },
  context: unknown,
  accessToken: string,
): Promise<LineMessageObject[]> {
  const textChunks = input.text?.trim() ? sendableChunks(input.text, LINE_PUSH_TOOL_ID) : [];
  const rich = await withUploadedImages(input.messages ?? [], context, LINE_PUSH_TOOL_ID);
  let outgoing: LineMessageObject[];
  try {
    outgoing = withQuickReply(
      [...textChunks.map((chunk): LineMessageObject => ({ type: "text", text: chunk })), ...rich.map(toLineMessage)],
      input.buttons,
    );
  } catch (error) {
    throw new Error(`${LINE_PUSH_TOOL_ID}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (outgoing.length === 0) {
    throw new Error(`${LINE_PUSH_TOOL_ID} was given an empty message — there is nothing to send.`);
  }
  const problem = await lineValidationProblem(accessToken, "multicast", outgoing);
  if (problem) throw new Error(`${LINE_PUSH_TOOL_ID}: LINE would refuse this: ${problem}`);
  return outgoing;
}

/**
 * One push or multicast call: retried once with LINE's retry key, noted for the
 * owner's quota alert, and, when the account is out of messages, an error the
 * agent can explain instead of a bare 429.
 */
async function countedSend(
  toolId: string,
  agentSlug: string,
  accessToken: string,
  path: string,
  body: unknown,
): Promise<void> {
  try {
    await lineSend(accessToken, path, body);
    void noteLineCountedSend(agentSlug, accessToken, "sent");
  } catch (err) {
    if (err instanceof LineSendError && err.monthlyLimit) {
      void noteLineCountedSend(agentSlug, accessToken, "monthly_limit");
      throw new Error(
        `${toolId} could not send: this LINE Official Account has used its monthly message allowance. Nothing more can be pushed until next month or until the owner raises the plan in LINE Official Account Manager. Replies to people who write in are free and still work. The agent's owner gets an inbox alert.`,
      );
    }
    if (err instanceof LineSendError) {
      throw new Error(
        `${toolId} could not deliver the message (${err.status ? `HTTP ${err.status}` : "no answer"}): ${err.detail}`,
      );
    }
    throw err;
  }
}

/**
 * Chunk the body, refusing text LINE would send nothing for.
 *
 * `chunkLineText` drops whitespace-only text to zero chunks (the adapter's own
 * `postMessage` substitutes a space for it, because a channel reply must post
 * something). A tool must not: looping over zero chunks makes no API call at
 * all, and the tool would still return `delivered` — a send reported to the
 * user, and audited, that never happened.
 */
function sendableChunks(text: string, toolId: string): string[] {
  const chunks = chunkLineText(text);
  if (chunks.length === 0) {
    throw new Error(`${toolId} was given an empty message — there is nothing to send.`);
  }
  return chunks;
}

export function callingAgentSlug(context: unknown, toolId: string): string {
  const agentSlug =
    ((context as { agent?: { agentId?: unknown } } | undefined)?.agent?.agentId as
      | string
      | undefined) ?? null;
  if (!agentSlug) throw new Error(`${toolId} could not determine which agent is calling it.`);
  return agentSlug;
}

/** This agent's own LINE channel token — the identity every push goes out as. */
export function channelAccessToken(agentSlug: string): string {
  const accessToken = process.env[lineSecretKeys(agentSlug).accessToken];
  if (!accessToken) {
    throw new Error(
      "This agent has no LINE channel connected. Show the LINE connect card with `request_connection` (lane 'line'), or connect it from the agent's Connections tab.",
    );
  }
  return accessToken;
}
