/**
 * The API key switch in Claude Code Cody's model picker, for one message.
 *
 * The person turns API key on beside Send, and that message's `claude` runs
 * on this agent computer's Anthropic API key (Settings → Keychain) through
 * the relay (claude-api-relay.ts) instead of on the agent's Claude plan. With
 * the switch off nothing changes: the plan, and only the plan. Nothing falls
 * back to the key when there is no plan (2026-12-04).
 *
 * The switch reaches the run as `coding_cli_auth` in its request context
 * (coding-cli-choice.ts). From there the agent computer does it itself, so it
 * holds whatever command the agent writes:
 *
 *   - Every command the turn starts gets `AGENT_OS_CLAUDE_AUTH=api-key` and a
 *     relay key for this agent (`AGENT_OS_CLAUDE_KEY`) in its environment, a
 *     background one included. Mastra hands the sandbox a command and its
 *     options, not the turn, so the turn's additions travel in an
 *     AsyncLocalStorage set around the run's stream (background-runs.ts) and
 *     the sandbox adds them to each command (sandbox-exec-limit.ts).
 *   - The `claude` front (shims/claude) sees them and points Claude Code at
 *     the relay with that key. In a chat that works in a folder on the Mac, the
 *     Mac's Claude Code is pointed there by the Agent OS app
 *     (mac-folder-relay.mjs).
 *   - A turn without the switch gives its commands none of this, so a
 *     `claude` there runs on the plan.
 *
 * A follow-up turn (when a run this message started finishes) carries the
 * choice on (process-follow-ups.ts): it is still that message's work.
 */
import { AsyncLocalStorage } from "node:async_hooks";

import { claudeApiRelayToken } from "./claude-api-relay.js";
import { CODING_CLI_API_KEY_AUTH, codingCliUsesApiKey } from "./coding-cli-choice.js";

/** `api-key` in a command's environment: run Claude Code on the agent computer's key. */
export const CLAUDE_AUTH_ENV = "AGENT_OS_CLAUDE_AUTH";
/** The relay key Claude Code sends in place of the real one (claude-api-relay.ts). */
export const CLAUDE_KEY_ENV = "AGENT_OS_CLAUDE_KEY";

export type TurnCommandEnv = Readonly<Record<string, string>>;

const store = new AsyncLocalStorage<TurnCommandEnv>();

/**
 * What this turn adds to its commands' environment, or null when nothing: an
 * agent that runs Claude Code (`claude_code_pull_token`), in a message sent
 * with API key on.
 */
export function claudeApiKeyTurnEnv(args: {
  gatewaySecret: string;
  agentSlug: string;
  toolNames: readonly string[] | null | undefined;
  requestContext: { get?: (key: string) => unknown } | null | undefined;
  now?: number;
}): TurnCommandEnv | null {
  if (!(args.toolNames ?? []).includes("claude_code_pull_token")) return null;
  if (!codingCliUsesApiKey(args.requestContext)) return null;
  return {
    [CLAUDE_AUTH_ENV]: CODING_CLI_API_KEY_AUTH,
    [CLAUDE_KEY_ENV]: claudeApiRelayToken(args.gatewaySecret, args.agentSlug, args.now),
  };
}

/** Run `fn` (a turn's stream, start to end) with its additions known to the commands it runs. */
export function runWithTurnCommandEnv<T>(env: TurnCommandEnv | null, fn: () => T): T {
  return env ? store.run(env, fn) : fn();
}

/** Whether the command being started now belongs to a message sent with API key on. */
export function turnUsesClaudeApiKey(): boolean {
  return store.getStore()?.[CLAUDE_AUTH_ENV] === CODING_CLI_API_KEY_AUTH;
}

/**
 * A command's environment with the turn's additions, which win: a command
 * cannot pass a relay key of its own choosing. Unchanged outside such a turn.
 */
export function withTurnCommandEnv<T extends Record<string, string | undefined>>(
  env: T | undefined,
): T | Record<string, string | undefined> | undefined {
  const turn = store.getStore();
  return turn ? { ...env, ...turn } : env;
}
