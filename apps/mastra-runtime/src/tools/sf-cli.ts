import { join } from "node:path";

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import {
  agentOwnFolder,
  agentOwnFolderOfConfigHome,
  removeAgentConfigPath,
  writeAgentConfigFile,
} from "../agent-config-file.js";
import { agentSfHome, loadEnv } from "../config.js";
import { agentScopedSecretKey } from "../secrets.js";
import { sharedKeyDeniedMessage, sharedKeyUsable } from "../shared-key-policy.js";

/**
 * Salesforce CLI auth bridge — `sf_pull_auth`.
 *
 * The Salesforce specialist drives the official `sf` CLI from its shell. The
 * CLI cannot complete a browser login inside the agent computer (`sf org login
 * web` is blocked in container mode by design), so auth arrives as a Salesforce
 * *auth URL* (`force://…`, the output of `sf org auth show-sfdx-auth-url` on
 * the operator's own machine), resolved per agent:
 *
 *  1. `SFDX_AUTH_URL__<SLUG>` — the org connected to THIS agent (the
 *     "Salesforce" card on its page, `salesforce` connection lane). An org
 *     login is an identity, so each agent connects its own — two agents can
 *     export from two different orgs, and removing one agent's connection
 *     never signs out another.
 *  2. `SFDX_AUTH_URL` — the workspace-wide fallback from Settings → Keychain.
 *
 * This tool copies the resolved credential into the calling agent's `authurl`
 * file (`FUNFO_SF_HOME`, injected per agent by the sandbox env). The on-volume
 * `sf` wrapper notices a new/updated `authurl` and performs the actual
 * `sf org login sfdx-url` lazily before the next command, setting the org as
 * the default. Unlike the OAuth lanes there is no expiry to refresh — the auth
 * URL embeds a long-lived refresh token — so the agent calls this once before
 * its first `sf` use and again only after an auth error (e.g. the credential
 * was rotated or the agent's connection changed).
 */

export const SF_PULL_AUTH_TOOL_ID = "sf_pull_auth";

const AUTH_URL_RE = /^force:\/\/[^\s]+@[^\s]+$/;

/**
 * The auth URL an agent uses, per-agent first then workspace — same suffix
 * convention as the per-agent Exa key (`agentScopedSecretKey` in secrets.ts,
 * kept in sync with the control plane's `agentScopedRuntimeSecretKey`). Pure
 * over the env so the priority rule is testable without a live agent run.
 */
export function pickSfAuthUrl(
  env: Record<string, string | undefined>,
  agentSlug: string | null,
): { authUrl: string; source: "agent" | "workspace" } | null {
  const perAgent = agentSlug ? env[agentScopedSecretKey("SFDX_AUTH_URL", agentSlug)]?.trim() : undefined;
  if (perAgent) return { authUrl: perAgent, source: "agent" };
  const workspace = env.SFDX_AUTH_URL?.trim();
  return workspace ? { authUrl: workspace, source: "workspace" } : null;
}

/**
 * Everything a past connection left in the agent's Salesforce home: the staged
 * `authurl`, the wrapper's `.auth-applied` mark, and the CLI's own org auth
 * (`.sf`/`.sfdx` — where it keeps its copy of the refresh token, which is the
 * part that would otherwise outlive a disconnect).
 */
const STAGED_AUTH_ENTRIES = ["authurl", ".auth-applied", ".sf", ".sfdx"];

/**
 * Best-effort: a home that was never created is already in the wanted state.
 * Exported for the test — this is the revocation half of the tool's contract,
 * not an implementation detail.
 */
export async function clearStagedAuth(home: string): Promise<void> {
  await Promise.all(
    STAGED_AUTH_ENTRIES.map((entry) =>
      // Not through a link the agent's commands planted (agent-config-file.ts).
      removeAgentConfigPath(agentOwnFolderOfConfigHome(home), join(home, entry)).catch(() => undefined),
    ),
  );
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

export const sfPullAuthTool = createTool({
  id: SF_PULL_AUTH_TOOL_ID,
  description:
    "Write this agent's Salesforce credential (the org connected on its page, falling back to the agent computer-wide SFDX_AUTH_URL secret if this agent may use it) so `sf` shell commands are authenticated against that org. Call once before the first `sf` use and again after any authentication error, then retry the command. If it reports no credential, show the connect card with `request_connection` (lane 'salesforce') — never run `sf org login web` yourself (browser login cannot complete on the agent computer).",
  inputSchema: z.object({}),
  outputSchema: pullAuthOutput,
  execute: async (_input, context) => {
    const env = loadEnv();
    const slug = callingAgentSlug(context);
    if (!slug) {
      return {
        status: "error" as const,
        message: "Could not resolve the executing agent for the credential write.",
      };
    }

    const resolved = pickSfAuthUrl(process.env, slug);
    if (!resolved) {
      // No credential to stage means no credential to KEEP: clear whatever an
      // earlier connection left behind. The control plane already sweeps this
      // dir when the connection is removed (salesforce-auth.ts) — this is the
      // second line of defense for the case that sweep never landed, and it is
      // why "no secret" is a state worth acting on rather than just reporting.
      await clearStagedAuth(agentSfHome(env.root, slug));
      return {
        status: "no_secret" as const,
        message:
          "No Salesforce org is connected to this agent, and the agent computer has no SFDX_AUTH_URL fallback (any previously stored sign-in on this agent computer has been cleared). Show the connect card with `request_connection` (lane 'salesforce'): the user runs `sf org login web --alias agent-os` then `sf org auth show-sfdx-auth-url --target-org agent-os` on their own computer and pastes the force:// URL into the card, then call this tool again.",
      };
    }
    if (resolved.source === "workspace" && !sharedKeyUsable("salesforce", slug)) {
      await clearStagedAuth(agentSfHome(env.root, slug));
      return { status: "not_approved" as const, message: sharedKeyDeniedMessage("salesforce") };
    }
    if (!AUTH_URL_RE.test(resolved.authUrl)) {
      const where =
        resolved.source === "agent"
          ? 'the credential connected on this agent\'s page (the "Salesforce" card)'
          : "the agent computer-wide SFDX_AUTH_URL secret (Settings → Keychain)";
      return {
        status: "invalid_secret" as const,
        message: `${where} does not look like a Salesforce auth URL (expected \`force://<clientId>:<clientSecret>:<refreshToken>@<instanceUrl>\`). Ask the user to re-copy the output of \`sf org auth show-sfdx-auth-url\` and save it again.`,
      };
    }

    // Write where the `sf` wrapper looks (FUNFO_SF_HOME/authurl). The wrapper
    // runs `sf org login sfdx-url` from it before the next command, so this
    // tool never shells out itself. Dir 0700 / file 0600 — under uid isolation
    // this keeps the credential private to this agent.
    const home = agentSfHome(env.root, slug);
    try {
      // Never through a link the agent's commands planted (agent-config-file.ts).
      await writeAgentConfigFile(agentOwnFolder(env.root, slug), join(home, "authurl"), resolved.authUrl);
    } catch (err) {
      return {
        status: "error" as const,
        message: `Could not write the credential file: ${
          err instanceof Error ? err.message : String(err)
        }`,
      };
    }

    return {
      status: "ok" as const,
      message: `Salesforce credential staged (${
        resolved.source === "agent"
          ? "this agent's own org connection"
          : "the agent computer-wide SFDX_AUTH_URL"
      }) — the next \`sf\` command signs in to that org automatically (it becomes the default org, alias \`funfo-org\`).`,
    };
  },
});
