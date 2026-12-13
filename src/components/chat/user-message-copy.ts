import { parseAnswerMessage } from "@/lib/agent-questions/validation";
import { parseProductSelection } from "@/lib/chat/product-selection";
import { parseSigninSavedMessage } from "@/lib/connections/browser-signin-message";
import { parseSiteAllowMessage } from "@/lib/connections/browser-site-allow";
import { parseTakeoverHandbackMessage } from "@/lib/connections/browser-takeover-message";
import { parseChannelConnectedMessage } from "@/lib/connections/channel-connected-message";
import { parseConnectionConnectedMessage } from "@/lib/connections/connection-connected-message";
import {
  CALL_HAND_OFF_TAG,
  PROCESS_FOLLOW_UP_TAG,
  TEMPLATE_BLOCK_TAGS,
  isHiddenTemplateTag,
  isTokenDirectiveTag,
  splitTemplateBlocks,
} from "./slash-command-templates";

/**
 * What the Copy button under a user message puts on the clipboard: the words
 * the person wrote, line breaks kept. The blocks the UI composed around them
 * come out: an `@agent` mention's handoff instructions and a `$skill`'s
 * loading instructions (the `@Name` and `$skill` are already in the typed
 * text), a phone call's hand-off, and the hidden plumbing blocks. A slash command's canned prompt becomes `/<command>`
 * followed by the typed text, the way the person would type it. An answer
 * to a question card copies only its answer. Machine-composed turns (sign-in
 * saved, a sign-in allowed on a site or not, browser handed back, connected, a picked product) hold nothing a
 * person wrote, so they copy nothing: "" means no Copy button.
 */
export function userMessageCopyText(content: string): string {
  const text = content.trim();
  if (
    !text ||
    parseProductSelection(text) ||
    parseSigninSavedMessage(text) ||
    parseSiteAllowMessage(text) ||
    parseTakeoverHandbackMessage(text) ||
    parseChannelConnectedMessage(text) ||
    parseConnectionConnectedMessage(text)
  ) {
    return "";
  }
  const body = parseAnswerMessage(text)?.body ?? text;
  const parts = splitTemplateBlocks(body, TEMPLATE_BLOCK_TAGS);
  const pieces: { text: string; command: boolean }[] = [];
  parts.forEach((part, index) => {
    if (part.kind === "template") {
      const dropped =
        isTokenDirectiveTag(part.id) ||
        part.id === CALL_HAND_OFF_TAG ||
        part.id === PROCESS_FOLLOW_UP_TAG ||
        isHiddenTemplateTag(part.id);
      if (!dropped) pieces.push({ text: `/${part.id}`, command: true });
      return;
    }
    // Text parts never sit next to each other, so any neighbour is a block;
    // the blank lines that separated it from the block go with it.
    let segment = part.text;
    if (index > 0) segment = segment.replace(/^\s+/, "");
    if (index < parts.length - 1) segment = segment.replace(/\s+$/, "");
    if (segment.trim()) pieces.push({ text: segment, command: false });
  });
  return pieces
    .map((piece, index) => {
      if (index === 0) return piece.text;
      const previous = pieces[index - 1];
      return (piece.command || previous.command ? " " : "\n\n") + piece.text;
    })
    .join("")
    .trim();
}
