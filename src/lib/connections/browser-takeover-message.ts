/**
 * The user-turn the take-control card sends once the browser is handed back.
 *
 * Two readers, one string — the same compose/parse split as
 * `browser-signin-message.ts`. The AGENT reads it as plain text: it is the
 * "your next message tells you when" half of `browser_request_takeover`'s
 * two-turn contract, so it names the page the browser was left on and tells
 * the agent to re-snapshot before acting. The WEB CHAT parses it back with
 * `parseTakeoverHandbackMessage` to render a tidy "browser handed back" chip
 * instead of the raw bracket text. Every other surface, and the transcript,
 * keeps the plain form.
 *
 * Pure string work — no I/O — so the card, the renderer, and the unit test
 * can all import it.
 */

export type TakeoverHandbackMessage = {
  /** Where the browser was left. Empty when the page could not be read. */
  url: string;
  /** The page's title at hand-back, when known. */
  title: string | null;
};

const PREFIX = "[Browser handed back";
const SUFFIX = ". Take a fresh browser_snapshot and continue from the page it is on.]";
const AT = " at ";
const TITLE_SEP = " — ";

export function composeTakeoverHandbackMessage(input: TakeoverHandbackMessage): string {
  const url = input.url.trim();
  const title = input.title?.trim() ?? "";
  const where = url ? `${AT}${url}${title ? `${TITLE_SEP}${title}` : ""}` : "";
  return `${PREFIX}${where}${SUFFIX}`;
}

/**
 * Inverse of `composeTakeoverHandbackMessage`, for RENDERING only. Returns
 * null for ordinary messages — render those untouched.
 */
export function parseTakeoverHandbackMessage(content: string): TakeoverHandbackMessage | null {
  if (!content.startsWith(PREFIX) || !content.endsWith(SUFFIX)) return null;
  const inner = content.slice(PREFIX.length, content.length - SUFFIX.length);
  if (!inner) return { url: "", title: null };
  if (!inner.startsWith(AT)) return null;
  const rest = inner.slice(AT.length);
  // A URL never contains the em-dash separator; a title may, so split on the
  // FIRST occurrence.
  const sep = rest.indexOf(TITLE_SEP);
  if (sep === -1) return { url: rest.trim(), title: null };
  const url = rest.slice(0, sep).trim();
  const title = rest.slice(sep + TITLE_SEP.length).trim();
  if (!url) return null;
  return { url, title: title || null };
}
