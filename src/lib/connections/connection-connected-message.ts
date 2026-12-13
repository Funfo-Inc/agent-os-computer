/**
 * The confirmation user-turn the in-chat connect card sends once its lane
 * reports connected.
 *
 * Two readers, one string — the same compose/parse split as
 * `browser-signin-message.ts`. The AGENT reads it as plain text: it is the
 * "your next message confirms the connection" half of `request_connection`'s
 * two-turn contract, so it names the brand and carries the lane id. The WEB
 * CHAT parses it back with `parseConnectionConnectedMessage` to render a tidy
 * "connected" chip instead of the raw bracket text. Every other surface, and
 * the transcript, keeps the plain form.
 *
 * Pure string work — no I/O — so the card, the renderer, and the unit test
 * can all import it.
 */

export type ConnectionConnectedMessage = {
  /** Connection-lane id (`gws`, `freee`, …) — what the agent's tools resolve. */
  lane: string;
  /** Brand shown to the human ("Google", "freee", …). */
  brand: string;
  /** Connected identity when the lane reports one (account email, org id, …). */
  account: string | null;
};

const PREFIX = "[Connected: ";
const SUFFIX = ". The account connection is ready — continue.]";
const ACCOUNT_SEP = " — ";

export function composeConnectionConnectedMessage(
  input: ConnectionConnectedMessage,
): string {
  const account = input.account?.trim() ?? "";
  return `${PREFIX}${input.brand} (${input.lane})${account ? `${ACCOUNT_SEP}${account}` : ""}${SUFFIX}`;
}

/**
 * Inverse of `composeConnectionConnectedMessage`, for RENDERING only. Returns
 * null for ordinary messages — render those untouched.
 */
export function parseConnectionConnectedMessage(
  content: string,
): ConnectionConnectedMessage | null {
  if (!content.startsWith(PREFIX) || !content.endsWith(SUFFIX)) return null;
  const inner = content.slice(PREFIX.length, content.length - SUFFIX.length);
  if (!inner.trim()) return null;
  // Brand/lane never contain the separator; the account (an email or org id)
  // never starts with one — so the FIRST occurrence splits correctly.
  const sep = inner.indexOf(ACCOUNT_SEP);
  const head = (sep === -1 ? inner : inner.slice(0, sep)).trim();
  const account = sep === -1 ? null : inner.slice(sep + ACCOUNT_SEP.length).trim() || null;
  const match = /^(.+) \(([a-z0-9-]+)\)$/.exec(head);
  if (!match) return null;
  const brand = match[1].trim();
  if (!brand) return null;
  return { lane: match[2], brand, account };
}
