/**
 * The confirmation user-turn the sign-in card sends after saving.
 *
 * Two readers, one string. The AGENT reads it as plain text — it is the "your
 * next message confirms the save" half of `browser_request_signin`'s two-turn
 * contract, so it must name the label and point at `browser_fill_secret`. The
 * WEB CHAT parses it back with `parseSigninSavedMessage` to render a tidy
 * "sign-in saved" chip instead of the raw bracket text (the same
 * compose/parse split as `composeAnswerMessage` for `ask_user`). Every other
 * surface, and the transcript, keeps the plain form.
 *
 * Pure string work — no I/O — so the card, the renderer, and the unit test
 * can all import it.
 */

export type SigninSavedMessage = {
  /** The normalized label the agent will pass to `browser_fill_secret`. */
  label: string;
  username: string | null;
};

const PREFIX = "[Saved sign-in: ";
const SUFFIX = ". Continue with browser_fill_secret.]";
const USERNAME_SEP = " — username ";

export function composeSigninSavedMessage(input: SigninSavedMessage): string {
  const username = input.username?.trim() ?? "";
  return `${PREFIX}${input.label}${username ? `${USERNAME_SEP}${username}` : ""}${SUFFIX}`;
}

/**
 * Inverse of `composeSigninSavedMessage`, for RENDERING only. Returns null for
 * ordinary messages — render those untouched.
 */
export function parseSigninSavedMessage(content: string): SigninSavedMessage | null {
  if (!content.startsWith(PREFIX) || !content.endsWith(SUFFIX)) return null;
  const inner = content.slice(PREFIX.length, content.length - SUFFIX.length);
  if (!inner.trim()) return null;
  const sep = inner.indexOf(USERNAME_SEP);
  if (sep === -1) return { label: inner.trim(), username: null };
  const label = inner.slice(0, sep).trim();
  const username = inner.slice(sep + USERNAME_SEP.length).trim();
  if (!label) return null;
  return { label, username: username || null };
}
