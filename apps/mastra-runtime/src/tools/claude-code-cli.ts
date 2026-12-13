import { existsSync } from "node:fs";
import { join } from "node:path";

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { agentOwnFolder, ensurePlainFolder, writeAgentConfigFile } from "../agent-config-file.js";
import { claudeApiKeyFor, claudeApiRelayUrl } from "../claude-api-relay.js";
import { turnUsesClaudeApiKey } from "../claude-api-turn.js";
import { hasCliSignIn } from "../cli-signin.js";
import { agentClaudeHome, loadEnv } from "../config.js";
import { callAgentOsApi } from "../tool-http.js";
import { readJson, isRecord } from "./common.js";

/**
 * Claude Code CLI auth bridge — `claude_code_pull_token`.
 *
 * The Claude Code specialist drives the `claude` coding-agent CLI from its
 * shell, running on the Claude subscription connected to THIS agent (the
 * "Connect Claude Code" card on the agent's page — the user pastes the output
 * of the official `claude setup-token` flow there). The on-volume `claude`
 * wrapper scopes the CLI to this agent via FUNFO_CLAUDE_HOME (injected per
 * agent by the sandbox env) and reads its credential from the `token` file
 * under it. This tool fills that file: it exchanges the runtime's gateway
 * secret for the stored token (`/api/runtime/claude-code/token`) and writes
 * it where the wrapper exports it as CLAUDE_CODE_OAUTH_TOKEN.
 *
 * Setup-tokens are long-lived (~1 year) with no refresh half, so one call per
 * session is plenty; when the token eventually expires or is revoked the CLI
 * fails with an auth error, the agent calls this tool again, and — if the
 * stored token itself is dead — the user reconnects with a fresh
 * `claude setup-token` from the card.
 *
 * The other way an agent is connected: a person signed in to Claude Code on
 * this agent computer, from that same card, with Claude Code's own
 * `claude auth login` (cli-signin.ts). Claude Code keeps that sign-in in the
 * agent's config dir and renews it itself, so there is nothing to fetch or
 * write: this tool only confirms it is there. It is checked first, and no
 * request goes to the control plane when it is.
 *
 * A message sent with API key turned on in the model picker runs on neither:
 * its `claude` commands run on the Anthropic API key in Settings → Keychain,
 * through the relay on this agent computer (claude-api-turn.ts). The agent
 * computer sets that up for the message's commands itself, so this tool only
 * checks that the key is there and this agent may use it, and says so. Off,
 * it never falls back to the key.
 */

export const CLAUDE_CODE_PULL_TOKEN_TOOL_ID = "claude_code_pull_token";

type ClaudeCodeToolScope = { agentSlug?: string };

function scopeFromContext(context: unknown): ClaudeCodeToolScope {
  const rc = (context as { requestContext?: { get?: (k: string) => unknown } } | undefined)
    ?.requestContext;
  const agentSlug = rc?.get?.("agent_slug");
  return typeof agentSlug === "string" ? { agentSlug } : {};
}

// The token is written to a file the wrapper `cat`s into an env var — reject
// anything outside the token alphabet so a malformed value can't smuggle
// shell-relevant bytes. Mirrors the control plane's shape check.
const TOKEN_RE = /^sk-ant-[A-Za-z0-9]{2,20}-[A-Za-z0-9_-]{20,512}$/;

const pullTokenOutput = z.object({
  status: z.enum(["ok", "no_connection", "not_approved", "reconnect", "error"]),
  message: z.string(),
  /** Masked hint of the connected token (`sk-ant-…wxyz`), when written. */
  tokenHint: z.string().nullable(),
});

export const claudeCodePullTokenTool = createTool({
  id: CLAUDE_CODE_PULL_TOKEN_TOOL_ID,
  description:
    "Make sure the `claude` CLI is connected for this agent: to its Claude plan, or, for a message sent with API key turned on in the model picker, to this agent computer's Anthropic API key. Call once before the first `claude` shell command in a session, and again whenever a command fails with an authentication/401 error, then retry the command. In Agent OS chat, for a long background Claude Code run, use --output-format stream-json --verbose --include-partial-messages and leave stdout attached (no file redirection). Then call background_follow_up with its PID and claudeActivity: true so the person can follow its work live. If it reports no connection, tell the user to open the Claude Code card on this agent's page and connect there — never run `claude auth login`, `claude setup-token` or `/login` yourself.",
  inputSchema: z.object({}),
  outputSchema: pullTokenOutput,
  execute: async (_input, context) => {
    const scope = scopeFromContext(context);
    const env = loadEnv();
    if (!scope.agentSlug) {
      return {
        status: "error" as const,
        message: "Could not resolve the executing agent for the token request.",
        tokenHint: null,
      };
    }
    // API key on for this message: the plan is not used, so nothing is fetched.
    if (turnUsesClaudeApiKey()) return apiKeyStatus(scope.agentSlug);
    // A sign-in made on this agent computer needs nothing from the control
    // plane. A pasted token, when there is one too, still wins in the `claude`
    // front, so only answer here when no token file exists.
    const claudeHome = agentClaudeHome(env.root, scope.agentSlug);
    if (!existsSync(join(claudeHome, "token")) && hasCliSignIn(env, "claude-code", scope.agentSlug)) {
      return {
        status: "ok" as const,
        message:
          "Claude Code is signed in on this agent computer for this agent — `claude` commands run on that sign-in. If a command still fails with an authentication error, ask the user to open the Claude Code card on this agent's page and sign in again.",
        tokenHint: null,
      };
    }
    if (!env.agentOsApiUrl) {
      return {
        status: "error" as const,
        message: "Control plane not configured (missing agentOsApiUrl).",
        tokenHint: null,
      };
    }

    let res: Response;
    try {
      res = await callAgentOsApi(
        `${env.agentOsApiUrl}/api/runtime/claude-code/token`,
        env.gatewaySecret,
        { tenantId: env.tenantId, agentSlug: scope.agentSlug },
      );
    } catch (err) {
      return {
        status: "error" as const,
        message: `Could not reach the control plane for the credential: ${
          err instanceof Error ? err.message : String(err)
        }`,
        tokenHint: null,
      };
    }

    if (res.status === 404) {
      return {
        status: "no_connection" as const,
        message:
          "Claude Code is not connected for this agent yet. Ask the user to open this agent's page and connect a Claude plan from the Claude Code card (the card walks them through it — never ask for a token or a code in chat), then call this tool again. Or, to run on the Anthropic API key in Settings → Keychain instead, the user sends the message again with API key turned on in the model picker beside Send.",
        tokenHint: null,
      };
    }
    if (res.status === 409) {
      return {
        status: "reconnect" as const,
        message:
          "The Claude Code connection needs to be reconnected. Ask the user to open this agent's page and reconnect from the Claude Code card.",
        tokenHint: null,
      };
    }
    const body = await readJson(res);
    if (!res.ok || !isRecord(body) || typeof body.token !== "string") {
      return {
        status: "error" as const,
        message: `Credential fetch failed (HTTP ${res.status}).`,
        tokenHint: null,
      };
    }
    const token = body.token;
    if (!TOKEN_RE.test(token)) {
      return {
        status: "error" as const,
        message:
          "The Claude credential came back in an unexpected shape and was not written. Ask the user to reconnect from this agent's page.",
        tokenHint: null,
      };
    }

    // Write where the `claude` wrapper looks: the `token` file it exports as
    // CLAUDE_CODE_OAUTH_TOKEN, plus the CLI's config dir. Dirs 0700 / files
    // 0600 — under uid isolation this keeps the credential private to this
    // agent. Seed `.claude.json` (onboarding-complete marker) only when the
    // CLI hasn't created it yet, so its own state is never clobbered.
    const home = claudeHome;
    const configDir = join(home, "config");
    try {
      // Never through a link the agent's commands planted (agent-config-file.ts).
      const base = agentOwnFolder(env.root, scope.agentSlug);
      await ensurePlainFolder(base, configDir);
      await writeAgentConfigFile(base, join(home, "token"), `${token}\n`);
      const claudeJson = join(configDir, ".claude.json");
      if (!existsSync(claudeJson)) {
        await writeAgentConfigFile(base, claudeJson, `${JSON.stringify({ hasCompletedOnboarding: true })}\n`);
      }
    } catch (err) {
      return {
        status: "error" as const,
        message: `Could not write the credential file: ${
          err instanceof Error ? err.message : String(err)
        }`,
        tokenHint: null,
      };
    }

    const tokenHint = typeof body.tokenHint === "string" ? body.tokenHint : null;
    return {
      status: "ok" as const,
      message:
        "Claude credential written — `claude` commands run on the connected Claude subscription.",
      tokenHint,
    };
  },
});

type PullTokenOutput = z.infer<typeof pullTokenOutput>;

/**
 * A message sent with API key on: whether its `claude` commands can run on the
 * Keychain's Anthropic key. Nothing is written; the commands get the relay key
 * from the agent computer (claude-api-turn.ts).
 */
function apiKeyStatus(agentSlug: string): PullTokenOutput {
  const verdict = claudeApiKeyFor(agentSlug);
  if (!verdict.ok) {
    return {
      status: verdict.reason === "not_approved" ? "not_approved" : "no_connection",
      message:
        verdict.reason === "not_approved"
          ? `API key is turned on for this message, but ${verdict.message} Or the sender can turn API key off in the model picker beside Send to use the Claude plan.`
          : verdict.message,
      tokenHint: null,
    };
  }
  if (!claudeApiRelayUrl()) {
    return {
      status: "error",
      message:
        "This agent computer could not start the relay Claude Code uses for the Anthropic API key. Ask the user to restart the agent computer from Settings → Overview, or to turn API key off in the model picker to use the Claude plan.",
      tokenHint: null,
    };
  }
  return {
    status: "ok",
    message:
      "API key is on for this message: the `claude` commands you start for it run on this agent computer's Anthropic API key from Settings → Keychain, billed to that key, not on the Claude plan. The agent computer sets this up for those commands; add nothing to the command, and the key itself stays out of your shell.",
    tokenHint: null,
  };
}
