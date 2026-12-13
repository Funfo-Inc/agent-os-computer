/**
 * The shape of OpenAI's Codex OAuth callback, in one dependency-free module.
 *
 * Deliberately free of `server-only`, Supabase, and node builtins: the same
 * constants have to be readable by the control-plane exchange
 * ([`./codex-oauth.ts`](./codex-oauth.ts)), the `/auth/callback` route, and the
 * connect card in the browser. Keep it that way — importing this from a client
 * component must not drag the server half into the bundle.
 */

/**
 * The only redirect OpenAI's Codex OAuth client accepts: a loopback address on
 * the user's own machine. We never run a listener there, so the browser lands
 * on an unreachable page (ERR_CONNECTION_REFUSED) carrying `?code=…` in its
 * address bar — the manual paste-code flow the Codex ecosystem uses.
 *
 * Must be byte-identical between the authorize leg and the token exchange, so
 * both read it from here.
 */
export const CODEX_REDIRECT_URI = "http://localhost:1455/auth/callback";

/** Prefix OpenAI stamps on Codex authorization codes (`ac_…`). */
const CODEX_CODE_PREFIX = "ac_";

/**
 * Does this `/auth/callback` hit belong to the ChatGPT (Codex) flow rather
 * than a Supabase magic link?
 *
 * The two collide on path only by coincidence — OpenAI's loopback redirect
 * happens to end in `/auth/callback`, the same path our magic links use. So a
 * user who "fixes" the dead localhost URL by swapping in the Agent OS origin
 * arrives at the magic-link handler, which would burn the code on a failed
 * `exchangeCodeForSession` and dump them at `/login?error=…`.
 *
 * Both markers are absent from Supabase callbacks: Supabase codes are UUIDs and
 * it never sends `scope`.
 */
export function isCodexAuthCallback(params: URLSearchParams): boolean {
  const code = params.get("code");
  if (!code) return false;
  if (code.startsWith(CODEX_CODE_PREFIX)) return true;
  // `+`-separated in the raw query; URLSearchParams decodes those to spaces.
  return (params.get("scope") ?? "").split(/[\s+]+/).includes("offline_access");
}

/**
 * Cheap "is this worth submitting?" check for text the user (or the clipboard)
 * hands us, before spending a round-trip on the exchange. Deliberately loose:
 * the authoritative parse lives in the exchange, and a false positive there
 * just produces a readable error.
 */
export function looksLikeCodexPaste(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return trimmed.includes("code=") || trimmed.startsWith(CODEX_CODE_PREFIX);
}
