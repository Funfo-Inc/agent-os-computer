import { join } from "node:path";

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { agentOwnFolder, writeAgentConfigFile } from "../agent-config-file.js";
import { cliSignIn, hasCliSignIn } from "../cli-signin.js";
import { agentGithubConfigHome, loadEnv } from "../config.js";
import { connectionPersonFromRequestContext } from "../connection-person.js";
import { callAgentOsApi } from "../tool-http.js";
import { readJson, isRecord } from "./common.js";

/**
 * GitHub CLI auth bridge — `github_pull_token`.
 *
 * The GitHub specialist drives the official `gh` CLI (baked into the runtime
 * image) from its shell. Unlike the lark/gws/codex CLIs, `gh` needs no
 * on-volume wrapper: it reads its credential from `$GH_CONFIG_DIR/hosts.yml`,
 * and the sandbox env points `GH_CONFIG_DIR` at this agent's own config home
 * (workspace.ts). This tool fills that file: it exchanges the runtime's
 * gateway secret for a GitHub access token minted by the control plane
 * (`/api/runtime/github/token`) and writes `hosts.yml` plus a sibling
 * `gitconfig` (pointed at by `GIT_CONFIG_GLOBAL`) so plain `git` over HTTPS
 * authenticates through `gh auth git-credential` and commits carry the
 * connected account's identity.
 *
 * The refresh token — when the platform's GitHub app issues one — never
 * reaches the runtime (docs/plans/per-agent-auth.md); the user connects the
 * GitHub account from the agent's chat-page "Connect GitHub" card.
 *
 * Classic OAuth-App tokens do not expire, so one call per session is usually
 * enough; GitHub-App user tokens last ~8h. The agent calls this before its
 * first `gh`/`git` use in a session and again on any auth/401 error.
 */

export const GITHUB_PULL_TOKEN_TOOL_ID = "github_pull_token";

type GithubToolScope = { agentSlug?: string; ownerUserId?: string; userId?: string };

function scopeFromContext(context: unknown): GithubToolScope {
  const rc = (context as { requestContext?: { get?: (k: string) => unknown } } | undefined)
    ?.requestContext;
  const agentSlug = rc?.get?.("agent_slug");
  const userId = rc?.get?.("user_id");
  // The person this turn acts for, never a shared thread's creator for its viewer.
  const owner = connectionPersonFromRequestContext(rc);
  return {
    ...(typeof agentSlug === "string" ? { agentSlug } : {}),
    ...(owner ? { ownerUserId: owner } : {}),
    ...(typeof userId === "string" ? { userId } : {}),
  };
}

// The token and login are interpolated into YAML and gitconfig. Both come from
// GitHub via the control plane, but validate the shape here anyway — a value
// carrying a newline or quote would break out of its field. Bail rather than
// write a malformed credential file.
const LOGIN_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const TOKEN_RE = /^[A-Za-z0-9_.-]{8,255}$/;

const GITHUB_HOST = "github.com";

/**
 * `hosts.yml` in the layout gh writes after its own config migration: the
 * per-user map plus the flat `user`/`oauth_token` keys older code paths read.
 * Writing both means gh never has to migrate (and never rewrites) the file.
 */
function hostsYaml(login: string, token: string): string {
  return [
    `${GITHUB_HOST}:`,
    "    git_protocol: https",
    "    users:",
    `        ${login}:`,
    `            oauth_token: ${token}`,
    `    user: ${login}`,
    `    oauth_token: ${token}`,
    "",
  ].join("\n");
}

/**
 * The per-agent global git config. `gh auth git-credential` reads the same
 * `GH_CONFIG_DIR` the shell exports, so `git` clone/fetch/push over HTTPS
 * authenticate as this agent's connected account with no token in the URL.
 * The empty `helper =` first resets any inherited helper chain (gh does the
 * same in `gh auth setup-git`). `user.email` uses GitHub's noreply address so
 * commits attribute to the account without exposing a private email.
 */
function gitConfig(login: string, userId: number | null): string {
  const email =
    userId === null ? `${login}@users.noreply.github.com` : `${userId}+${login}@users.noreply.github.com`;
  return [
    "[user]",
    `\tname = ${login}`,
    `\temail = ${email}`,
    `[credential "https://${GITHUB_HOST}"]`,
    "\thelper = ",
    "\thelper = !gh auth git-credential",
    `[credential "https://gist.${GITHUB_HOST}"]`,
    "\thelper = ",
    "\thelper = !gh auth git-credential",
    "",
  ].join("\n");
}

const pullTokenOutput = z.object({
  status: z.enum(["ok", "no_connection", "reconnect", "error"]),
  message: z.string(),
  /** The connected GitHub login, when the credential was written. */
  login: z.string().nullable(),
  /** Null for a classic OAuth-App token, which does not expire. */
  expiresInMinutes: z.number().nullable(),
});

export const githubPullTokenTool = createTool({
  id: GITHUB_PULL_TOKEN_TOOL_ID,
  description:
    "Make sure the `gh` CLI and `git` are signed in to GitHub for this agent. Call once before the first `gh` or `git` shell command in a session, and again whenever one fails with an authentication/401 error, then retry the command. If it reports no connection, tell the user to open this agent's page and connect from the GitHub card — never run `gh auth login` yourself.",
  inputSchema: z.object({}),
  outputSchema: pullTokenOutput,
  execute: async (_input, context) => {
    const scope = scopeFromContext(context);
    const env = loadEnv();
    if (!scope.agentSlug) {
      return {
        status: "error" as const,
        message: "Could not resolve the executing agent for the token request.",
        login: null,
        expiresInMinutes: null,
      };
    }
    if (!env.agentOsApiUrl) {
      return {
        status: "error" as const,
        message: "Control plane not configured (missing agentOsApiUrl).",
        login: null,
        expiresInMinutes: null,
      };
    }

    let res: Response;
    try {
      res = await callAgentOsApi(`${env.agentOsApiUrl}/api/runtime/github/token`, env.gatewaySecret, {
        tenantId: env.tenantId,
        agentSlug: scope.agentSlug,
        ...(scope.ownerUserId ? { ownerUserId: scope.ownerUserId } : {}),
      });
    } catch (err) {
      return {
        status: "error" as const,
        message: `Could not reach the control plane for a token: ${
          err instanceof Error ? err.message : String(err)
        }`,
        login: null,
        expiresInMinutes: null,
      };
    }

    if (res.status === 404) {
      // Nothing stored for this agent. It may still be signed in with GitHub's
      // own sign-in, made on this agent computer from the GitHub card
      // (cli-signin.ts): `gh` then holds the sign-in itself, and there is
      // nothing to write. Ask `gh`, so a sign-in that was revoked is not
      // reported as working.
      if (hasCliSignIn(env, "github", scope.agentSlug)) {
        const own = await cliSignIn({ env, kind: "github", agentSlug: scope.agentSlug, action: "status" }).catch(
          () => null,
        );
        if (own?.signedIn === true) {
          return {
            status: "ok" as const,
            message: `GitHub is signed in on this agent computer for this agent${
              own.account?.name ? ` as ${own.account.name}` : ""
            } — \`gh\` and \`git\` act as that account.`,
            login: own.account?.name ?? null,
            expiresInMinutes: null,
          };
        }
      }
      return {
        status: "no_connection" as const,
        message:
          "No GitHub account is connected to this agent yet. Ask the user to open this agent's page and connect from the GitHub card, as the GitHub account the agent should act as, then call this tool again.",
        login: null,
        expiresInMinutes: null,
      };
    }
    if (res.status === 409) {
      return {
        status: "reconnect" as const,
        message:
          "The GitHub connection needs to be reconnected. Ask the user to open this agent's page and reconnect from the GitHub card.",
        login: null,
        expiresInMinutes: null,
      };
    }
    const body = await readJson(res);
    if (!res.ok || !isRecord(body) || typeof body.accessToken !== "string") {
      return {
        status: "error" as const,
        message: `Token mint failed (HTTP ${res.status}).`,
        login: null,
        expiresInMinutes: null,
      };
    }

    const token = body.accessToken;
    const login = typeof body.login === "string" ? body.login : "";
    const userId = typeof body.userId === "number" ? body.userId : null;
    if (!TOKEN_RE.test(token) || !LOGIN_RE.test(login)) {
      return {
        status: "error" as const,
        message:
          "The GitHub credential came back in an unexpected shape and was not written. Ask the user to reconnect GitHub from this agent's page.",
        login: null,
        expiresInMinutes: null,
      };
    }

    // Dir 0700 / files 0600 — under uid isolation this keeps the credential
    // private to this agent. `gh` itself writes hosts.yml with the same mode.
    const home = agentGithubConfigHome(env.root, scope.agentSlug);
    try {
      // Never through a link the agent's commands planted (agent-config-file.ts).
      const base = agentOwnFolder(env.root, scope.agentSlug);
      await writeAgentConfigFile(base, join(home, "hosts.yml"), hostsYaml(login, token));
      await writeAgentConfigFile(base, join(home, "gitconfig"), gitConfig(login, userId));
    } catch (err) {
      return {
        status: "error" as const,
        message: `Could not write the GitHub credential files: ${
          err instanceof Error ? err.message : String(err)
        }`,
        login: null,
        expiresInMinutes: null,
      };
    }

    // A classic OAuth-App token has no expiry (`expiresAt` null); a GitHub-App
    // user token lasts ~8h and is re-minted from the stored refresh token.
    const expiresAt = typeof body.expiresAt === "number" ? body.expiresAt : null;
    const expiresInMinutes =
      expiresAt !== null ? Math.max(1, Math.round((expiresAt - Date.now()) / 60_000)) : null;
    return {
      status: "ok" as const,
      message:
        expiresInMinutes === null
          ? `GitHub credential written — \`gh\` and \`git\` are authenticated as @${login}.`
          : `GitHub credential refreshed — \`gh\` and \`git\` are authenticated as @${login} for about ${expiresInMinutes} minutes.`,
      login,
      expiresInMinutes,
    };
  },
});
