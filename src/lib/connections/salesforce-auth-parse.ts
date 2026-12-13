/**
 * Server-free helpers for the `salesforce` connection lane (no `server-only`),
 * so the connect card and the unit tests can import them alongside the server
 * handler (`salesforce-auth.ts`) — the same split as `exa-key-parse.ts`.
 */

/**
 * Shape check for a pasted Salesforce auth URL, as
 * `sf org auth show-sfdx-auth-url` prints it:
 * `force://<clientId>:<clientSecret>:<refreshToken>@<instanceUrl>` (client id
 * and secret may be empty for the CLI's default connected app, so the strict
 * shape is just scheme + credentials + host). Trims whitespace/newlines from a
 * terminal copy; returns null when the shape is wrong.
 */
export function normalizeSfdxAuthUrl(raw: string): string | null {
  const value = raw.trim();
  if (!/^force:\/\/[^\s]+@[^\s]+$/.test(value)) return null;
  return value;
}

/** Printed by the sweep script below on the way out; its absence = failure. */
export const SALESFORCE_SWEEP_MARKER = "SF_DISCONNECT_OK";

/**
 * The disconnect sweep: log the agent's `sf` CLI out of the org and delete its
 * Salesforce home (`FUNFO_SF_HOME` — `authurl`, `.auth-applied`, and the CLI's
 * own `.sf`/`.sfdx` org auth).
 *
 * Deleting the stored secret alone revokes NOTHING. `sf_pull_auth` stages the
 * auth URL onto the volume, the wrapper signs in with it once, and the CLI then
 * keeps its own copy of the refresh token — which the auth URL embeds and which
 * does not expire the way the OAuth lanes' staged access tokens do. The wrapper
 * re-authenticates only when `authurl` is newer than `.auth-applied`, and a
 * disconnect never rewrites `authurl`, so without this sweep the agent keeps
 * exporting from the removed org indefinitely.
 *
 * `sf org logout --all --no-prompt` runs first because it is the CLI's own
 * supported way out of an org — whether it also revokes server-side is not
 * something Salesforce documents, so it is a courtesy, not the guarantee. It is
 * best-effort (a deleted org, an expired token or a CLI that was never
 * installed must not block the removal); the `rm -rf` is what actually ends the
 * agent's access, and it is what the marker attests to.
 *
 * Throws on a slug outside the slug alphabet: it is interpolated into a shell
 * script, and the DB resolution upstream is not the place to rely on for that.
 */
export function salesforceSweepScript(agentSlug: string): string {
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(agentSlug)) {
    throw new Error(`invalid agent slug: ${agentSlug}`);
  }
  return `set -u
ROOT="\${MASTRA_ROOT:-/home/mastra}"
SF_HOME="$ROOT/agents/${agentSlug}/.config/sf"
BIN="$ROOT/bin/sf"
if [ -x "$BIN" ] && [ -d "$SF_HOME" ]; then
  FUNFO_SF_HOME="$SF_HOME" "$BIN" org logout --all --no-prompt >/dev/null 2>&1 || true
fi
rm -rf "$SF_HOME" 2>/dev/null || true
if [ -e "$SF_HOME" ]; then
  echo "SF_DISCONNECT_RESIDUE" >&2
  exit 1
fi
echo ${SALESFORCE_SWEEP_MARKER}`;
}
