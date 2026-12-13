import { join } from "node:path";

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { agentOwnFolder, writeAgentConfigFile } from "../agent-config-file.js";
import { agentCodexHome, loadEnv } from "../config.js";
import { callAgentOsApi } from "../tool-http.js";
import { readJson, isRecord } from "./common.js";

/**
 * Codex CLI auth bridge — `codex_pull_token`.
 *
 * The Codex specialist drives OpenAI's `codex` coding-agent CLI from its
 * shell, running on the workspace's ChatGPT (Codex) subscription — the same
 * workspace-level connection the `codex/*` chat models use (in the Mac app,
 * the Codex signed in on the Mac, whether or not the models use it: see
 * `CODEX_CLI_TOKEN_USE`). Codex reads its
 * credential from `auth.json` under
 * `CODEX_HOME`, which the on-volume `codex` wrapper points at this agent's
 * own home via FUNFO_CODEX_HOME (injected per agent by the sandbox env). This
 * tool fills that file: it exchanges the runtime's gateway secret for a
 * short-lived access token minted by the control plane
 * (`/api/runtime/llm-oauth/token`) and writes Codex's ChatGPT auth entry.
 *
 * The refresh token never reaches the runtime: the `refresh_token` field
 * (required by Codex's auth schema) is filled with a sentinel, so when the
 * access token expires Codex's own refresh fails fast instead of silently
 * minting — the agent then calls this tool again and retries. Access tokens
 * last ~1h, so the agent calls this before its first `codex` use in a session
 * and again on any auth/401 error.
 *
 * Codex also insists on an `id_token` and parses it as a JWT at load time
 * (an unparseable value makes the whole auth file unreadable — "invalid ID
 * token format"). The control plane keeps no id token, so this tool derives
 * one from the access token's own claims: the same `https://api.openai.com/auth`
 * block (account id, plan type) re-issued as an unsigned JWT. Codex only
 * reads claims from it — it is never sent to OpenAI.
 *
 * The tool also (re)writes the managed per-agent `config.toml`: the agent
 * computer is already the sandbox, so approvals and Codex's own sandbox are
 * off, and the CLI never self-updates (the platform pins the installed
 * version). Deterministic managed config — agents must not edit it.
 */

export const CODEX_PULL_TOKEN_TOOL_ID = "codex_pull_token";

/**
 * Sentinel for Codex's required `refresh_token` field. Never a valid OpenAI
 * refresh token — its only job is to make the schema parse while keeping the
 * real refresh token on the control plane.
 */
const REFRESH_SENTINEL = "funfo-managed";

/**
 * Managed per-agent Codex config (`$CODEX_HOME/config.toml`). Every key here
 * is validated against the pinned CLI with `--strict-config`; add nothing
 * the pinned version does not know, or every run fails at config load.
 */
export const MANAGED_CONFIG_TOML = `# Managed by Agent OS — do not edit; codex_pull_token rewrites this file.
approval_policy = "never"
sandbox_mode = "danger-full-access"
check_for_update_on_startup = false
`;

type CodexToolScope = { agentSlug?: string };

function scopeFromContext(context: unknown): CodexToolScope {
  const rc = (context as { requestContext?: { get?: (k: string) => unknown } } | undefined)
    ?.requestContext;
  const agentSlug = rc?.get?.("agent_slug");
  return typeof agentSlug === "string" ? { agentSlug } : {};
}

function base64UrlEncode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

/** Decode a JWT's payload without verifying it; null when it isn't a JWT. */
function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length < 2 || !parts[1]) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The `id_token` Codex requires, derived from the access token's claims.
 *
 * Codex parses it as `header.payload.signature` (all three non-empty) and
 * reads only `email` and the `https://api.openai.com/auth` claims block
 * (`chatgpt_account_id`, `chatgpt_plan_type`, `chatgpt_user_id`, `user_id`).
 * The ChatGPT access token carries the same block, so it is copied over —
 * string values only, nothing else — and re-issued unsigned. When the access
 * token yields no claims (a non-JWT), the block still names the account id
 * the control plane reported, which is enough for Codex to load the file.
 */
export function syntheticIdToken(accessToken: string, accountId: string | null): string {
  const claims = decodeJwtPayload(accessToken) ?? {};
  const sourceAuth = isRecord(claims["https://api.openai.com/auth"])
    ? (claims["https://api.openai.com/auth"] as Record<string, unknown>)
    : {};
  const auth: Record<string, string> = {};
  for (const key of ["chatgpt_account_id", "chatgpt_plan_type", "chatgpt_user_id", "user_id"]) {
    const value = sourceAuth[key];
    if (typeof value === "string" && value) auth[key] = value;
  }
  if (!auth.chatgpt_account_id && accountId) auth.chatgpt_account_id = accountId;
  const payload: Record<string, unknown> = { "https://api.openai.com/auth": auth };
  const profile = claims["https://api.openai.com/profile"];
  const email = isRecord(profile) && typeof profile.email === "string" ? profile.email : null;
  if (email) payload.email = email;
  if (typeof claims.exp === "number") payload.exp = claims.exp;
  const header = base64UrlEncode(JSON.stringify({ alg: "none", typ: "JWT" }));
  return `${header}.${base64UrlEncode(JSON.stringify(payload))}.funfo`;
}

/** Codex's `auth.json` for a ChatGPT-subscription login. */
export function codexAuthJson(input: {
  accessToken: string;
  accountId: string | null;
  now?: Date;
}): Record<string, unknown> {
  return {
    OPENAI_API_KEY: null,
    tokens: {
      id_token: syntheticIdToken(input.accessToken, input.accountId),
      access_token: input.accessToken,
      refresh_token: REFRESH_SENTINEL,
      ...(input.accountId ? { account_id: input.accountId } : {}),
    },
    last_refresh: (input.now ?? new Date()).toISOString(),
  };
}

const pullTokenOutput = z.object({
  status: z.enum(["ok", "no_connection", "reconnect", "error"]),
  message: z.string(),
  expiresInMinutes: z.number().nullable(),
});

/**
 * Sent as `use` with the token request: the token is for the `codex` CLI this
 * agent runs, not for a `codex/*` model (`codex-model.ts` sends no `use`). The
 * two are the same ChatGPT connection, except in the Mac app while the person's
 * agents run on an API key: the CLI then still gets the sign-in of the Codex
 * on that Mac, and a model gets nothing.
 */
export const CODEX_CLI_TOKEN_USE = "codex-cli";

/**
 * What a refused token request becomes for the agent. The control plane may
 * send `advice`, which says what to tell the person better than a fixed line
 * can: in the Mac app the answer is about the Codex on their Mac, not about
 * Settings. Null when the request was not refused this way.
 */
export function pullTokenRefusal(
  httpStatus: number,
  body: unknown,
): { status: "no_connection" | "reconnect"; message: string; expiresInMinutes: null } | null {
  if (httpStatus !== 404 && httpStatus !== 409) return null;
  const advice =
    isRecord(body) && typeof body.advice === "string" && body.advice.trim() ? body.advice.trim() : null;
  if (httpStatus === 404) {
    return {
      status: "no_connection",
      message:
        advice ??
        "No ChatGPT plan is connected to this agent computer yet. Tell the user that ChatGPT has to be connected in Settings (in the cloud an owner or admin does it), then call this tool again.",
      expiresInMinutes: null,
    };
  }
  return {
    status: "reconnect",
    message:
      advice ??
      "The agent computer's ChatGPT connection needs to be made again. Tell the user to reconnect ChatGPT in Settings (in the cloud an owner or admin does it).",
    expiresInMinutes: null,
  };
}

/**
 * Write where the `codex` wrapper points CODEX_HOME: `auth.json` +
 * `config.toml` directly under this agent's home, plus a sibling `.expires`
 * (epoch seconds) so the wrapper can warn when a stale credential is about to
 * be used. Dirs 0700 / files 0600 — under uid isolation this keeps the
 * credential private to this agent. Only ever an access token: the refresh
 * half is the `funfo-managed` sentinel.
 */
async function writeAgentCredential(
  root: string,
  agentSlug: string,
  token: { accessToken: string; accountId: string | null; expiresAt: number | null },
): Promise<z.infer<typeof pullTokenOutput>> {
  const home = agentCodexHome(root, agentSlug);
  const authPath = join(home, "auth.json");
  const expiresAtMs =
    token.expiresAt !== null && token.expiresAt > Date.now() ? token.expiresAt : Date.now() + 55 * 60_000;
  const authEntry = codexAuthJson({ accessToken: token.accessToken, accountId: token.accountId });
  try {
    // Never through a link the agent's commands planted (agent-config-file.ts).
    const base = agentOwnFolder(root, agentSlug);
    await writeAgentConfigFile(base, authPath, `${JSON.stringify(authEntry, null, 2)}\n`);
    await writeAgentConfigFile(base, `${authPath}.expires`, String(Math.floor(expiresAtMs / 1000)));
    await writeAgentConfigFile(base, join(home, "config.toml"), MANAGED_CONFIG_TOML);
  } catch (err) {
    return {
      status: "error" as const,
      message: `Could not write the credential file: ${err instanceof Error ? err.message : String(err)}`,
      expiresInMinutes: null,
    };
  }
  const expiresInMinutes = Math.max(1, Math.round((expiresAtMs - Date.now()) / 60_000));
  return {
    status: "ok" as const,
    message: `ChatGPT credential refreshed — \`codex\` commands are authenticated for about ${expiresInMinutes} minutes.`,
    expiresInMinutes,
  };
}

export const codexPullTokenTool = createTool({
  id: CODEX_PULL_TOKEN_TOOL_ID,
  description:
    "Refresh this agent's ChatGPT-plan credential for the `codex` CLI. Call once before the first `codex` shell command in a session, and again whenever a command fails with an authentication/401 or token-refresh error, then retry the command. If it reports no connection, tell the user what its message says to tell them (ChatGPT connected in Settings, or in the Mac app Codex signed in on their own computer) — never run `codex login` yourself. In Agent OS chat, for a long background Codex run, add `--json` and leave stdout attached (no file redirection; `-o <file>` is fine), then call background_follow_up with its PID so the person can follow its work live.",
  inputSchema: z.object({}),
  outputSchema: pullTokenOutput,
  execute: async (_input, context) => {
    const scope = scopeFromContext(context);
    const env = loadEnv();
    if (!scope.agentSlug) {
      return {
        status: "error" as const,
        message: "Could not resolve the executing agent for the token request.",
        expiresInMinutes: null,
      };
    }
    if (!env.agentOsApiUrl) {
      return {
        status: "error" as const,
        message: "Control plane not configured (missing agentOsApiUrl).",
        expiresInMinutes: null,
      };
    }

    let res: Response;
    try {
      res = await callAgentOsApi(
        `${env.agentOsApiUrl}/api/runtime/llm-oauth/token`,
        env.gatewaySecret,
        { tenantId: env.tenantId, use: CODEX_CLI_TOKEN_USE },
      );
    } catch (err) {
      return {
        status: "error" as const,
        message: `Could not reach the control plane for a token: ${
          err instanceof Error ? err.message : String(err)
        }`,
        expiresInMinutes: null,
      };
    }

    const body = await readJson(res);
    const refused = pullTokenRefusal(res.status, body);
    if (refused) return refused;
    if (!res.ok || !isRecord(body) || typeof body.accessToken !== "string") {
      return {
        status: "error" as const,
        message: `Token mint failed (HTTP ${res.status}).`,
        expiresInMinutes: null,
      };
    }

    return writeAgentCredential(env.root, scope.agentSlug, {
      accessToken: body.accessToken,
      accountId: typeof body.accountId === "string" && body.accountId ? body.accountId : null,
      expiresAt: typeof body.expiresAt === "number" ? body.expiresAt : null,
    });
  },
});
