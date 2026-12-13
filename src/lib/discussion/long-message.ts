const TEXT_BLOCK_MIN_CHARACTERS = 1_000;
const TEXT_BLOCK_MIN_LINES = 12;

function isLongText(text: string): boolean {
  return text.length >= TEXT_BLOCK_MIN_CHARACTERS || text.split(/\r?\n/).length >= TEXT_BLOCK_MIN_LINES;
}

/**
 * Presentation only: older discussions did not record paste boundaries.
 * Keep a short opening request (and the addressed recipient) visible, then
 * fold the long remainder. The two slices always reproduce the original body;
 * nothing changes in storage, message editing, or the agent's input.
 */
export function splitLongMessage(body: string): { intro: string; block: string | null } {
  if (!isLongText(body)) return { intro: body, block: null };

  const recipient = body.match(/^(?:<@(?:u|a|e):[^>\r\n]+>[ \t]*)+/)?.[0] ?? "";
  const content = body.slice(recipient.length);
  const paragraphBreak = /\r?\n[ \t]*\r?\n/.exec(content);
  if (paragraphBreak) {
    const opening = content.slice(0, paragraphBreak.index);
    const splitAt = recipient.length + paragraphBreak.index + paragraphBreak[0].length;
    // Don't pull a document heading, code fence or list out of its text block.
    if (opening.length <= 320 && opening.split(/\r?\n/).length <= 3
      && !/^\s*(?:#{1,6}\s|```|~~~|>|[-*+]\s|\d+[.)]\s)/.test(opening)
      && isLongText(body.slice(splitAt))) {
      return { intro: body.slice(0, splitAt), block: body.slice(splitAt) };
    }
  }
  return { intro: recipient, block: content };
}
