/**
 * Hosting providers that copy an end user or an agent reads must never name.
 * An install that runs on its own provider can list it here; the copy tests
 * then ban it too.
 */
export const HOSTING_NAMES: readonly string[] = [];

/**
 * One case-insensitive pattern for `HOSTING_NAMES` and a test's own banned
 * words (regex sources).
 */
export function bannedWords(...words: string[]): RegExp {
  const parts = [...HOSTING_NAMES.map((name) => `\\b${name}`), ...words];
  // An empty pattern would match everything; nothing to ban matches nothing.
  return parts.length ? new RegExp(parts.join("|"), "i") : /(?!)/;
}
