/**
 * Pasted-key parsing for the `exa` connection lane. Split out of `exa-key.ts`
 * (which is `server-only`) so the shape rule is unit-testable.
 */

/**
 * Accept a pasted Exa API key, or reject it. Tolerates the ways a key arrives
 * from a terminal or an env file — wrapping quotes, an `EXA_API_KEY=` prefix —
 * and rejects anything that is plainly not a single key (embedded whitespace, a
 * whole command line, a URL). The alphabet stays permissive on purpose: Exa's
 * key format is theirs to change, and a shape check that outlives its accuracy
 * locks users out of their own account. Verification is Exa's job at first
 * search, not ours at paste time.
 */
export function normalizeExaApiKey(raw: string): string | null {
  let value = raw.trim();
  value = value.replace(/^(?:export\s+)?EXA_API_KEY\s*[=:]\s*/i, "").trim();
  value = value.replace(/^["'`]|["'`]$/g, "").trim();
  if (!/^[A-Za-z0-9_\-.]{16,200}$/.test(value)) return null;
  return value;
}
