import { join } from "node:path";

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import {
  agentOwnFolder,
  agentOwnFolderOfConfigHome,
  removeAgentConfigPath,
  writeAgentConfigFile,
} from "../agent-config-file.js";
import { agentCloudflareHome, agentSupabaseHome, agentVercelHome, loadEnv } from "../config.js";
import { agentScopedSecretKey } from "../secrets.js";
import { sharedKeyDeniedMessage, sharedKeyUsable } from "../shared-key-policy.js";

/**
 * Token auth bridge for the CLIs that sign in with one personal access token —
 * `supabase_pull_auth`, `vercel_pull_auth` and `cloudflare_pull_auth`.
 *
 * Same posture as `aws_pull_auth` (tools/aws-cli.ts): the sandbox env withholds
 * tenant secrets from shell commands, so the token is staged onto the volume
 * instead, resolved per agent:
 *
 *  1. `<KEY>__<SLUG>` — the token connected to THIS agent (the "Supabase" /
 *     "Vercel" card on its page). A token is an identity: it decides which
 *     account, organizations and projects the agent reaches.
 *  2. `<KEY>` — the agent computer-wide fallback from Settings → Keychain.
 *
 * The tool writes the token to `token` in the agent's CLI home
 * (FUNFO_SUPABASE_HOME / FUNFO_VERCEL_HOME, injected per agent by the sandbox
 * env); the on-volume wrapper exports it as the variable the CLI reads
 * (SUPABASE_ACCESS_TOKEN / VERCEL_TOKEN). Tokens don't refresh, so the agent
 * calls this once before its first command and again only after an auth error.
 */

export const SUPABASE_PULL_AUTH_TOOL_ID = "supabase_pull_auth";
export const VERCEL_PULL_AUTH_TOOL_ID = "vercel_pull_auth";
export const CLOUDFLARE_PULL_AUTH_TOOL_ID = "cloudflare_pull_auth";

export type TokenCli = {
  toolId: string;
  /** Connection lane id, for `request_connection`. */
  lane: "supabase" | "vercel" | "cloudflare";
  brand: string;
  /** The shell command the wrapper provides. */
  command: string;
  /** Runtime secret holding the token (agent-scoped first, then this name). */
  secretKey: string;
  home: (root: string, slug: string) => string;
  /** Shape check; mirrors `cli-token-auth-parse.ts` in the control plane. */
  pattern: RegExp;
  /** Where the user creates a token. */
  tokenUrl: string;
  /** A harmless command that proves which account the agent acts as. */
  whoami: string;
  /** Sign-in commands the agent must never run itself. */
  loginCommands: string;
};

export const SUPABASE_TOKEN_CLI: TokenCli = {
  toolId: SUPABASE_PULL_AUTH_TOOL_ID,
  lane: "supabase",
  brand: "Supabase",
  command: "supabase",
  secretKey: "SUPABASE_ACCESS_TOKEN",
  home: agentSupabaseHome,
  pattern: /^sbp_[A-Za-z0-9_-]{16,256}$/,
  tokenUrl: "https://supabase.com/dashboard/account/tokens",
  whoami: "supabase projects list",
  loginCommands: "`supabase login`",
};

export const VERCEL_TOKEN_CLI: TokenCli = {
  toolId: VERCEL_PULL_AUTH_TOOL_ID,
  lane: "vercel",
  brand: "Vercel",
  command: "vercel",
  secretKey: "VERCEL_TOKEN",
  home: agentVercelHome,
  pattern: /^[A-Za-z0-9_-]{16,256}$/,
  tokenUrl: "https://vercel.com/account/tokens",
  whoami: "vercel whoami",
  loginCommands: "`vercel login`",
};

// Wrangler reads CLOUDFLARE_API_TOKEN. An API token is 40 characters today;
// the bounds leave room for a longer format without accepting a pasted
// sentence (mirrors `cli-token-auth-parse.ts`).
export const CLOUDFLARE_TOKEN_CLI: TokenCli = {
  toolId: CLOUDFLARE_PULL_AUTH_TOOL_ID,
  lane: "cloudflare",
  brand: "Cloudflare",
  command: "wrangler",
  secretKey: "CLOUDFLARE_API_TOKEN",
  home: agentCloudflareHome,
  pattern: /^[A-Za-z0-9._-]{32,512}$/,
  tokenUrl: "https://dash.cloudflare.com/profile/api-tokens",
  whoami: "wrangler whoami",
  loginCommands: "`wrangler login` or `wrangler logout`",
};

export type CliToken = { token: string; source: "agent" | "workspace" };

/**
 * The token an agent uses: its own first, then the agent computer's. Pure over
 * the env so the priority rule is testable without a live agent run.
 */
export function pickCliToken(
  cli: TokenCli,
  env: Record<string, string | undefined>,
  agentSlug: string | null,
): CliToken | null {
  const own = agentSlug ? env[agentScopedSecretKey(cli.secretKey, agentSlug)]?.trim() : null;
  if (own) return { token: own, source: "agent" };
  const shared = env[cli.secretKey]?.trim();
  return shared ? { token: shared, source: "workspace" } : null;
}

/**
 * Remove everything a past connection left behind. The home is the CLI's HOME
 * (wrapper), so besides the staged `token` it holds only the CLI's own state —
 * including any login a stray `supabase login` / `vercel login` saved — and all
 * of it goes, so a revoked token never lingers in a cache.
 */
export async function clearStagedCliToken(home: string): Promise<void> {
  // Not through a link the agent's commands planted (agent-config-file.ts).
  await removeAgentConfigPath(agentOwnFolderOfConfigHome(home), home).catch(() => undefined);
}

/** The agent whose turn is calling — null when the caller isn't an agent run. */
function callingAgentSlug(context: unknown): string | null {
  const rc = (context as { requestContext?: { get?: (k: string) => unknown } } | undefined)
    ?.requestContext;
  const slug = rc?.get?.("agent_slug");
  return typeof slug === "string" && slug.trim() ? slug.trim() : null;
}

const pullAuthOutput = z.object({
  status: z.enum(["ok", "no_secret", "not_approved", "invalid_secret", "error"]),
  message: z.string(),
});

export function cliTokenPullDescription(cli: TokenCli): string {
  return `Write this agent's ${cli.brand} token (the token connected on its page, falling back to the agent computer-wide ${cli.secretKey} secret if this agent may use it) so \`${cli.command}\` shell commands are authenticated. Call once before the first \`${cli.command}\` use and again after any authentication error, then retry the command. If it reports no token, show the connect card with \`request_connection\` (lane '${cli.lane}') — never ask for tokens in chat and never run ${cli.loginCommands} yourself.`;
}

function createCliTokenPullTool(cli: TokenCli) {
  return createTool({
    id: cli.toolId,
    description: cliTokenPullDescription(cli),
    inputSchema: z.object({}),
    outputSchema: pullAuthOutput,
    execute: async (_input, context) => {
      const env = loadEnv();
      const slug = callingAgentSlug(context);
      if (!slug) {
        return {
          status: "error" as const,
          message: "Could not resolve the executing agent for the token write.",
        };
      }

      const home = cli.home(env.root, slug);
      const resolved = pickCliToken(cli, process.env, slug);
      if (!resolved) {
        // No token to stage means no token to KEEP. The control plane sweeps
        // this dir when the connection is removed; this is the second line of
        // defense for when that sweep never landed.
        await clearStagedCliToken(home);
        return {
          status: "no_secret" as const,
          message: `No ${cli.brand} token is connected to this agent, and the agent computer has no ${cli.secretKey} fallback (any previously stored token on this agent computer has been cleared). Show the connect card with \`request_connection\` (lane '${cli.lane}'): the user creates a token at ${cli.tokenUrl} and pastes it into the card, then call this tool again.`,
        };
      }
      if (resolved.source === "workspace" && !sharedKeyUsable(cli.lane, slug)) {
        await clearStagedCliToken(home);
        return { status: "not_approved" as const, message: sharedKeyDeniedMessage(cli.lane) };
      }
      if (!cli.pattern.test(resolved.token)) {
        const where =
          resolved.source === "agent"
            ? `the token connected on this agent's page (the "${cli.brand}" card)`
            : `the agent computer-wide ${cli.secretKey} secret (Settings → Keychain)`;
        return {
          status: "invalid_secret" as const,
          message: `The token in ${where} is not a well-formed ${cli.brand} token. Ask the user to create a new token at ${cli.tokenUrl} and save it again.`,
        };
      }

      // Dir 0700 / file 0600 — under uid isolation this keeps the token private
      // to this agent. Clear first so state from a previous token never
      // outlives it.
      try {
        await clearStagedCliToken(home);
        await writeAgentConfigFile(agentOwnFolder(env.root, slug), join(home, "token"), `${resolved.token}\n`);
      } catch (err) {
        return {
          status: "error" as const,
          message: `Could not write the token file: ${err instanceof Error ? err.message : String(err)}`,
        };
      }

      return {
        status: "ok" as const,
        message: `${cli.brand} token staged (${
          resolved.source === "agent" ? "this agent's own token" : "the agent computer-wide token"
        }) — \`${cli.command}\` commands are now authenticated. Run \`${cli.whoami}\` to confirm which account you act as.`,
      };
    },
  });
}

export const supabasePullAuthTool = createCliTokenPullTool(SUPABASE_TOKEN_CLI);
export const vercelPullAuthTool = createCliTokenPullTool(VERCEL_TOKEN_CLI);
export const cloudflarePullAuthTool = createCliTokenPullTool(CLOUDFLARE_TOKEN_CLI);
