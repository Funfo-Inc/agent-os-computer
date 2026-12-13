/**
 * How much text one discussion message may carry — every discussion surface
 * at once (project channel, page/table/app discussions, task discussions,
 * feed groups).
 *
 * The limit is enforced out loud on both sides. The composer turns a paste
 * that would cross it into a text-file attachment and refuses to send a
 * typed draft over it; the routes answer 413 instead of storing a prefix.
 * The routes used to `slice(0, 10_000)` in silence, so a long paste reached
 * the channel — and the mentioned agent — cut mid-sentence with nothing to
 * say it had been cut.
 *
 * Pure module: shared by the composer and the route handlers.
 */

/**
 * Longest body a message may store, counted the way the routes count it
 * (UTF-16 code units of the trimmed body, mention and file tokens included).
 *
 * Sized so the whole message still fits the agent kickoff budget
 * (`KICKOFF_CHAR_BUDGET` in ./context-window) with room left for context:
 * a mention hands the agent the message whole, never a fragment of it.
 */
export const MAX_DISCUSSION_MESSAGE_CHARS = 50_000;

/** Usability thresholds for a single paste, independent of the message size cap. */
export const LONG_PASTE_CHARS = 5_000;
export const LONG_PASTE_LINES = 100;

export function isLongComposerPaste(text: string): boolean {
  if (text.length >= LONG_PASTE_CHARS) return true;
  // Treat CRLF as one break, and support clipboard text with bare CRs too.
  return text.split(/\r\n|\r|\n/).length >= LONG_PASTE_LINES;
}

export type DiscussionBodyResult =
  | { ok: true; text: string }
  | { ok: false; status: 400 | 413; error: string };

/** Validate a request's `body` field for a discussion message create or edit. */
export function readDiscussionBody(value: unknown): DiscussionBodyResult {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return { ok: false, status: 400, error: "body is required" };
  if (text.length > MAX_DISCUSSION_MESSAGE_CHARS) {
    return {
      ok: false,
      status: 413,
      error: `message is too long: ${text.length} characters, the limit is ${MAX_DISCUSSION_MESSAGE_CHARS}. Attach longer text as a file.`,
    };
  }
  return { ok: true, text };
}

/**
 * Whether pasting `pasteLength` characters into a draft that would send as
 * `draftLength` characters keeps the message within the limit. When it
 * doesn't, the composer attaches the paste as a text file instead of
 * inlining it.
 */
export function pasteFitsInline(draftLength: number, pasteLength: number): boolean {
  return draftLength + pasteLength <= MAX_DISCUSSION_MESSAGE_CHARS;
}
