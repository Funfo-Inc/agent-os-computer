// LINE message objects an agent can send beyond plain text, in one shape the
// LINE tools share: tap buttons (quick replies, card buttons), simple cards,
// raw Flex, images and stickers. Built here, then checked by LINE's own
// validate endpoint before anything is sent, so a mistake comes back to the
// agent as LINE's field-by-field reason instead of a failed send.
//
// What a tap does:
//   * a plain button (`label`, optional `text`) sends `text` (or the label) as
//     the person's own message, which the agent answers like anything else;
//   * `url` opens a link;
//   * `data` sends a tap the person doesn't type: the adapter hands it to the
//     agent as `[Tapped: <data>]` (a LINE postback);
//   * `pick` opens a date/time picker; the agent gets the pick with `data`;
//   * `ask` (quick replies only) opens the camera, the photo roll or location
//     sharing, which arrive as an ordinary image or location message.

import { z } from "zod";

import { LINE_API } from "./line-api.js";

export const MAX_QUICK_REPLIES = 13;
export const MAX_CARD_BUTTONS = 4;
/** LINE takes at most 5 message objects per call. */
export const MAX_MESSAGES_PER_CALL = 5;

const LINK_RE = /^(https?:|tel:|line:)/i;

export const buttonSchema = z.object({
  label: z.string().min(1).max(20).describe("What the button says, up to 20 characters."),
  text: z
    .string()
    .max(300)
    .optional()
    .describe(
      "What the person appears to send when they tap. Defaults to the label. With `data`, what shows in the chat instead (leave it out for a silent tap).",
    ),
  url: z.string().optional().describe("Open this https, tel or line link instead of sending a message."),
  data: z
    .string()
    .max(300)
    .optional()
    .describe("Send you this when tapped, without the person typing it. You receive `[Tapped: <data>]`."),
  pick: z
    .enum(["date", "time", "datetime"])
    .optional()
    .describe("Let the person pick a date, a time or both. You receive the pick with `data`."),
  ask: z
    .enum(["camera", "camera_roll", "location"])
    .optional()
    .describe("Tap buttons under a reply only: open the camera, the photo roll or location sharing."),
});
export type Button = z.infer<typeof buttonSchema>;

// A plain union, not `z.discriminatedUnion`: zod 4 writes the latter as JSON
// Schema `oneOf`, which OpenAI's strict tool schemas reject; `union` stays `anyOf`.
export const messageSchema = z.union([
  z.object({ type: z.literal("text"), text: z.string().min(1).max(5000) }),
  z.object({
    type: z.literal("card"),
    title: z.string().max(200).optional(),
    text: z.string().min(1).max(2000).describe("The card's body text."),
    imageUrl: z.string().optional().describe("Optional https link to a JPEG or PNG shown across the top."),
    buttons: z.array(buttonSchema).max(MAX_CARD_BUTTONS).optional().describe("Up to 4 buttons under the text."),
  }),
  z.object({
    type: z.literal("flex"),
    altText: z.string().min(1).max(400).describe("What notifications and old phones show instead, up to 400 characters."),
    contents: z
      .record(z.string(), z.unknown())
      .describe("A LINE Flex Message `bubble` or `carousel` object, exactly as LINE documents it."),
  }),
  z.object({
    type: z.literal("image"),
    url: z.string().optional().describe("https link to a JPEG or PNG, at most 10 MB."),
    path: z
      .string()
      .optional()
      .describe("Or the workspace path of a JPEG or PNG you made, at most 10 MB. It's uploaded for you."),
    previewUrl: z.string().optional().describe("https link to a smaller copy, at most 1 MB. Defaults to `url`."),
  }),
  z.object({
    type: z.literal("sticker"),
    packageId: z.string().min(1),
    stickerId: z.string().min(1),
  }),
]);
export type AgentLineMessage = z.infer<typeof messageSchema>;

export type LineMessageObject = { type: string; [key: string]: unknown };

type ButtonPlace = "quick_reply" | "card" | "rich_menu";

/** What a button tap does, as a LINE action object. Throws with a reason the agent can act on. */
export function buttonAction(button: Button, place: ButtonPlace): Record<string, unknown> {
  const label = button.label.trim();
  if (button.ask) {
    if (place !== "quick_reply") {
      throw new Error(`"${label}": \`ask\` only works on tap buttons under a reply.`);
    }
    return { type: button.ask === "camera_roll" ? "cameraRoll" : button.ask, label };
  }
  if (button.url !== undefined) {
    if (!LINK_RE.test(button.url.trim())) {
      throw new Error(`"${label}": \`url\` must be an https, http, tel or line link.`);
    }
    return { type: "uri", label, uri: button.url.trim() };
  }
  if (button.pick) {
    return { type: "datetimepicker", label, data: button.data?.trim() || label, mode: button.pick };
  }
  if (button.data !== undefined) {
    if (!button.data.trim()) throw new Error(`"${label}": \`data\` is empty.`);
    return {
      type: "postback",
      label,
      data: button.data,
      ...(button.text?.trim() ? { displayText: button.text.trim() } : {}),
    };
  }
  return { type: "message", label, text: button.text?.trim() || label };
}

/** A simple card as a Flex bubble: optional picture, title, text, up to 4 buttons. */
function cardMessage(card: Extract<AgentLineMessage, { type: "card" }>): LineMessageObject {
  const body: Array<Record<string, unknown>> = [];
  if (card.title?.trim()) {
    body.push({ type: "text", text: card.title.trim(), weight: "bold", size: "lg", wrap: true });
  }
  body.push({ type: "text", text: card.text, size: "sm", wrap: true, color: "#555555" });
  const buttons = card.buttons ?? [];
  const bubble: Record<string, unknown> = {
    type: "bubble",
    ...(card.imageUrl
      ? { hero: { type: "image", url: card.imageUrl, size: "full", aspectRatio: "20:13", aspectMode: "cover" } }
      : {}),
    body: { type: "box", layout: "vertical", spacing: "sm", contents: body },
    ...(buttons.length > 0
      ? {
          footer: {
            type: "box",
            layout: "vertical",
            spacing: "sm",
            contents: buttons.map((button, index) => ({
              type: "button",
              style: index === 0 ? "primary" : "secondary",
              height: "sm",
              action: buttonAction(button, "card"),
            })),
          },
        }
      : {}),
  };
  const altText = (card.title?.trim() || card.text).slice(0, 400);
  return { type: "flex", altText, contents: bubble };
}

/** One agent message as the object LINE takes. */
export function toLineMessage(message: AgentLineMessage): LineMessageObject {
  switch (message.type) {
    case "text":
      return { type: "text", text: message.text };
    case "card":
      return cardMessage(message);
    case "flex":
      return { type: "flex", altText: message.altText, contents: message.contents };
    case "image":
      if (!message.url) throw new Error("an image needs a `url` or a workspace `path`.");
      return {
        type: "image",
        originalContentUrl: message.url,
        previewImageUrl: message.previewUrl ?? message.url,
      };
    case "sticker":
      return { type: "sticker", packageId: message.packageId, stickerId: message.stickerId };
  }
}

/** Tap buttons under a message, as LINE's quick reply object. */
export function quickReply(buttons: readonly Button[]): { items: Array<Record<string, unknown>> } {
  if (buttons.length > MAX_QUICK_REPLIES) {
    throw new Error(`LINE shows at most ${MAX_QUICK_REPLIES} tap buttons under a message.`);
  }
  return { items: buttons.map((button) => ({ type: "action", action: buttonAction(button, "quick_reply") })) };
}

/** Put the tap buttons on the last message, the only place LINE shows them. */
export function withQuickReply(
  messages: LineMessageObject[],
  buttons: readonly Button[] | undefined,
): LineMessageObject[] {
  if (!buttons || buttons.length === 0 || messages.length === 0) return messages;
  const last = messages[messages.length - 1]!;
  return [...messages.slice(0, -1), { ...last, quickReply: quickReply(buttons) }];
}

/**
 * Ask LINE whether it would take these messages (`/v2/bot/message/validate/*`,
 * free, sends nothing). Returns null when it would, else LINE's reasons.
 */
export async function lineValidationProblem(
  accessToken: string,
  kind: "reply" | "push" | "multicast" | "broadcast" | "narrowcast",
  messages: LineMessageObject[],
  doFetch: typeof fetch = fetch,
): Promise<string | null> {
  for (let start = 0; start < messages.length; start += MAX_MESSAGES_PER_CALL) {
    const batch = messages.slice(start, start + MAX_MESSAGES_PER_CALL);
    const response = await doFetch(`${LINE_API}/v2/bot/message/validate/${kind}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messages: batch }),
    });
    if (response.ok) continue;
    const body = (await response.json().catch(() => null)) as {
      message?: unknown;
      details?: Array<{ message?: unknown; property?: unknown }>;
    } | null;
    const details = Array.isArray(body?.details)
      ? body.details
          .map((detail) => [detail?.property, detail?.message].filter(Boolean).join(": "))
          .filter(Boolean)
          .join("; ")
      : "";
    const message = typeof body?.message === "string" ? body.message : `HTTP ${response.status}`;
    return details ? `${message} (${details})` : message;
  }
  return null;
}

/**
 * What the agent sees for a postback tap. `data` is what the button carried;
 * a date/time pick adds what was picked. Exported for tests.
 */
export function postbackText(postback: {
  data?: string;
  params?: { date?: string; time?: string; datetime?: string };
}): string {
  const data = postback.data ?? "";
  const picked = postback.params?.datetime ?? postback.params?.date ?? postback.params?.time;
  return picked ? `[Picked: ${picked}${data ? ` for ${data}` : ""}]` : `[Tapped: ${data}]`;
}
