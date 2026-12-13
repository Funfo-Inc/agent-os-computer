import { parseChannelConnectedMessage } from "@/lib/connections/channel-connected-message";
import { parseConnectionConnectedMessage } from "@/lib/connections/connection-connected-message";
import { formatMention, splitMentionSegments, type ParsedMention } from "@/lib/projects/mentions";

/**
 * The message that tells an agent, in a group, that a connect card under its
 * reply was completed.
 *
 * In web chat the card sends the agent a confirmation turn
 * (`[Connected: …]`, connection-connected-message.ts). A group has no private
 * turn to send: the confirmation is an ordinary group message from the person
 * who connected, which mentions the agent, so the turn engine starts the
 * agent's next turn like any other mention. The agent reads the same text it
 * reads in web chat; the group shows it as a chip.
 *
 * Pure string work, shared by the card that posts it, the renderer and the
 * tests.
 */

export type ConversationConfirmation = {
  /** The mentions the message opens with: the agent it tells. */
  mentions: ParsedMention[];
  /** What was connected ("Google", "Slack"). */
  brand: string;
  /** The account or bot it is connected as, when the card reported one. */
  detail: string | null;
};

/** `<@a:slug|Name> [Connected: …]`: the mention is what starts the agent's turn. */
export function composeConversationConfirmation(agent: { slug: string; name: string | null }, text: string): string {
  return `${formatMention({ kind: "agent", ref: agent.slug, label: agent.name })} ${text}`;
}

/**
 * For RENDERING only: a message that is nothing but mentions followed by a
 * card's confirmation. Null for every other message, including one where a
 * person wrote something around the bracket text.
 */
export function parseConversationConfirmation(body: string): ConversationConfirmation | null {
  const segments = splitMentionSegments(body.trim());
  const mentions: ParsedMention[] = [];
  let index = 0;
  for (; index < segments.length; index += 1) {
    const segment = segments[index]!;
    if (segment.type === "mention") mentions.push(segment.mention);
    else if (segment.value.trim().length > 0) break;
  }
  if (mentions.length === 0 || index !== segments.length - 1) return null;
  const last = segments[index]!;
  if (last.type !== "text") return null;
  const text = last.value.trim();
  const connection = parseConnectionConnectedMessage(text);
  if (connection) return { mentions, brand: connection.brand, detail: connection.account };
  const channel = parseChannelConnectedMessage(text);
  return channel ? { mentions, brand: channel.brand, detail: channel.bot } : null;
}

/**
 * A UUID that is the same for the same key, in every browser. The
 * confirmation is posted with it as the message id, so however many people
 * have the group open when a connection completes, the group gets one
 * message and the agent one turn: the second post with the same id is a
 * replay or a refusal, never a second message.
 */
export async function stableUuid(key: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  const bytes = digest.slice(0, 16);
  // Version 4, variant 1: the shape the message id column and its checks expect.
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
