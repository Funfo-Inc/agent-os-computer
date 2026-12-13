/**
 * Server-free helpers for the token-paste CLI lanes — `supabase`, `vercel` and `cloudflare`
 * (no `server-only`), so the connect card and the unit tests can import them
 * alongside the server handler (`cli-token-auth.ts`) — the same split as
 * `aws-auth-parse.ts`.
 *
 * The shapes mirror the runtime's `TokenCli.pattern`
 * (apps/mastra-runtime/src/tools/cli-token-auth.ts): connect rejects what the
 * pull tool would later refuse to stage.
 */

export type CliTokenLaneId = "supabase" | "vercel" | "cloudflare";

export type CliTokenLaneSpec = {
  lane: CliTokenLaneId;
  brand: string;
  /** Workspace secret; the agent's own is `<secretKey>__<SLUG>`. */
  secretKey: string;
  /** The agent's CLI home under `agents/<slug>/.config/` (the runtime's `agent<Brand>Home`). */
  homeDir: string;
  pattern: RegExp;
  /** Where the person creates a token. */
  tokenUrl: string;
  /** Why a pasted value was refused (the connect error, like the AWS lane's). */
  invalidMessage: string;
};

export const CLI_TOKEN_LANES: Record<CliTokenLaneId, CliTokenLaneSpec> = {
  supabase: {
    lane: "supabase",
    brand: "Supabase",
    secretKey: "SUPABASE_ACCESS_TOKEN",
    homeDir: "supabase",
    pattern: /^sbp_[A-Za-z0-9_-]{16,256}$/,
    tokenUrl: "https://supabase.com/dashboard/account/tokens",
    invalidMessage:
      "That doesn't look like a Supabase access token — it starts with sbp_. Create one under Account → Access Tokens in the Supabase dashboard.",
  },
  vercel: {
    lane: "vercel",
    brand: "Vercel",
    secretKey: "VERCEL_TOKEN",
    homeDir: "vercel",
    pattern: /^[A-Za-z0-9_-]{16,256}$/,
    tokenUrl: "https://vercel.com/account/tokens",
    invalidMessage:
      "That doesn't look like a Vercel token. Create one under Account Settings → Tokens on vercel.com and paste it whole.",
  },
  // Wrangler reads it as CLOUDFLARE_API_TOKEN. 40 characters today; the bounds
  // leave room for a longer format.
  cloudflare: {
    lane: "cloudflare",
    brand: "Cloudflare",
    secretKey: "CLOUDFLARE_API_TOKEN",
    homeDir: "cloudflare",
    pattern: /^[A-Za-z0-9._-]{32,512}$/,
    tokenUrl: "https://dash.cloudflare.com/profile/api-tokens",
    invalidMessage:
      "That doesn't look like a Cloudflare API token. Create one under My Profile → API Tokens in the Cloudflare dashboard and paste it whole.",
  },
};

export function isCliTokenLane(lane: string): lane is CliTokenLaneId {
  return Object.hasOwn(CLI_TOKEN_LANES, lane);
}

/** Trim a pasted token (terminal and password-manager copies carry whitespace); null when the shape is wrong. */
export function normalizeCliToken(lane: CliTokenLaneId, raw: string): string | null {
  const value = raw.trim();
  return CLI_TOKEN_LANES[lane].pattern.test(value) ? value : null;
}

/** Printed by the sweep script below on the way out; its absence = failure. */
export const CLI_TOKEN_SWEEP_MARKER = "CLI_TOKEN_DISCONNECT_OK";

/**
 * The disconnect sweep: delete the agent's CLI home (the staged `token` and
 * the CLI's own state — the wrapper runs the CLI with HOME there).
 *
 * Deleting the stored secret alone revokes nothing: the pull tool copies the
 * token onto the volume and the wrapper reads that copy until something
 * removes it. (The token itself stays valid at Supabase / Vercel / Cloudflare — revoking it
 * is the user's call in their account settings, and the card says so.)
 *
 * Throws on a slug outside the slug alphabet: it is interpolated into a shell
 * script, and the DB resolution upstream is not the place to rely on for that.
 */
export function cliTokenSweepScript(lane: CliTokenLaneId, agentSlug: string): string {
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(agentSlug)) {
    throw new Error(`invalid agent slug: ${agentSlug}`);
  }
  return `set -u
ROOT="\${MASTRA_ROOT:-/home/mastra}"
CLI_HOME="$ROOT/agents/${agentSlug}/.config/${CLI_TOKEN_LANES[lane].homeDir}"
rm -rf "$CLI_HOME" 2>/dev/null || true
if [ -e "$CLI_HOME" ]; then
  echo "CLI_TOKEN_DISCONNECT_RESIDUE" >&2
  exit 1
fi
echo ${CLI_TOKEN_SWEEP_MARKER}`;
}
