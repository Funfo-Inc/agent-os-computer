/**
 * Claude Code's own commands, for the `/` menu of an agent that drives the
 * `claude` CLI (Claude Code Cody). docs/coding-cli-model-picker.md, "Claude
 * Code's own commands".
 *
 * Claude Code names its commands (its built-ins, and the skills, plugin
 * commands and custom commands in the agent's config folder) when a program
 * first talks to it over stream-json input: the answer to the `initialize`
 * request the Claude Agent SDK sends before anything else. That answer comes
 * before any model call and needs no sign-in, so a listing costs nothing on
 * the person's Claude plan. Checked on Claude Code 2.1.332.
 *
 * It runs the way the sign-in runs (cli-signin.ts): the vendor's binary, in a
 * sandbox that holds only this agent's Claude Code config folder. Hooks are
 * off and no MCP server starts, and the process is stopped as soon as it has
 * answered. The list is everything Claude Code reported; which of its
 * built-ins make sense in a one-shot `claude -p` run is the web app's call
 * (src/lib/coding-cli/claude-code-commands.ts), so that can change without a
 * new image.
 */
import { spawn as nodeSpawn } from "node:child_process";

import { cliToolCommand } from "./cli-signin.js";
import type { RuntimeEnv } from "./config.js";

export type ClaudeCodeCommand = {
  name: string;
  description: string;
  /** What the command takes after its name, as Claude Code words it ("[target]"). */
  argumentHint: string | null;
  /** True for a command that comes with Claude Code itself; null when it did not say. */
  builtin: boolean | null;
  aliases: string[];
};

export type ClaudeCodeCommandList = {
  /** False when Claude Code is not on this agent computer (Settings → CLI installs it). */
  installed: boolean;
  commands: ClaudeCodeCommand[];
};

const LIST_TIMEOUT_MS = 20_000;
/** A second look within this window reuses the first answer. */
const CACHE_MS = 60_000;
const MAX_COMMANDS = 500;
const MAX_NAME = 100;
const MAX_DESCRIPTION = 400;
const MAX_HINT = 200;
/** The answer is one line of JSON; anything past this is not the answer. */
const MAX_LINE = 4_000_000;

const REQUEST_ID = "agent-os-list-commands";

export const CLAUDE_CODE_LIST_ARGS = [
  "-p",
  "--input-format",
  "stream-json",
  "--output-format",
  "stream-json",
  "--verbose",
  // No MCP server of the agent's starts for a listing…
  "--strict-mcp-config",
  // …and no hook runs.
  "--settings",
  JSON.stringify({ disableAllHooks: true }),
];

export const INITIALIZE_REQUEST = `${JSON.stringify({
  type: "control_request",
  request_id: REQUEST_ID,
  request: { subtype: "initialize" },
})}\n`;

export class ClaudeCodeCommandsError extends Error {}

const clip = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);

/** One command from Claude Code's answer, or null when the entry is not one. */
function readCommand(value: unknown): ClaudeCodeCommand | null {
  if (!value || typeof value !== "object") return null;
  const entry = value as Record<string, unknown>;
  const name = typeof entry.name === "string" ? entry.name.trim().replace(/^\//, "") : "";
  if (!name || name.length > MAX_NAME || /\s/.test(name)) return null;
  const hint = typeof entry.argumentHint === "string" ? entry.argumentHint.trim() : "";
  return {
    name,
    description: clip(typeof entry.description === "string" ? entry.description.trim() : "", MAX_DESCRIPTION),
    argumentHint: hint ? clip(hint, MAX_HINT) : null,
    builtin: typeof entry.builtin === "boolean" ? entry.builtin : null,
    aliases: Array.isArray(entry.aliases)
      ? entry.aliases.filter((alias): alias is string => typeof alias === "string" && alias.length <= MAX_NAME).slice(0, 10)
      : [],
  };
}

/**
 * Read one line of Claude Code's output. The commands when it is the answer to
 * our `initialize` request, null for any other line. Throws when Claude Code
 * answered with an error.
 */
export function readInitializeAnswer(line: string): ClaudeCodeCommand[] | null {
  if (!line.includes(REQUEST_ID)) return null;
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    return null;
  }
  const outer = message as { type?: unknown; response?: Record<string, unknown> } | null;
  if (outer?.type !== "control_response" || !outer.response) return null;
  const response = outer.response;
  if (response.request_id !== REQUEST_ID) return null;
  if (response.subtype !== "success") {
    throw new ClaudeCodeCommandsError(
      typeof response.error === "string" ? clip(response.error, 300) : "Claude Code did not list its commands.",
    );
  }
  const body = response.response as { commands?: unknown } | undefined;
  if (!Array.isArray(body?.commands)) throw new ClaudeCodeCommandsError("Claude Code's answer had no command list.");
  const seen = new Set<string>();
  const out: ClaudeCodeCommand[] = [];
  for (const entry of body.commands) {
    const command = readCommand(entry);
    if (!command || seen.has(command.name)) continue;
    seen.add(command.name);
    out.push(command);
    if (out.length >= MAX_COMMANDS) break;
  }
  return out;
}

type ListChild = {
  /** Called with each chunk of stdout. */
  onStdout: (listener: (chunk: string) => void) => void;
  write: (text: string) => void;
  /** Close stdin: Claude Code then exits by itself. */
  end: () => void;
  kill: () => void;
  done: Promise<number | null>;
};

export type ListSpawner = (run: { command: string; args: string[]; env: Record<string, string>; cwd: string }) => ListChild;

const realSpawner: ListSpawner = ({ command, args, env, cwd }) => {
  const child = nodeSpawn(command, args, { env, cwd, stdio: ["pipe", "pipe", "ignore"] });
  child.stdin?.on("error", () => undefined);
  const done = new Promise<number | null>((resolve) => {
    child.on("error", () => resolve(null));
    child.on("close", (code) => resolve(code));
  });
  return {
    onStdout: (listener) => void child.stdout?.on("data", (chunk: Buffer) => listener(chunk.toString("utf8"))),
    write: (text) => void child.stdin?.write(text),
    end: () => void child.stdin?.end(),
    kill: () => void child.kill("SIGTERM"),
    done,
  };
};

let spawner: ListSpawner = realSpawner;

async function runList(env: RuntimeEnv, agentSlug: string): Promise<ClaudeCodeCommandList> {
  const run = cliToolCommand(env, "claude-code", agentSlug, CLAUDE_CODE_LIST_ARGS);
  if (!run) return { installed: false, commands: [] };
  const child = spawner(run);
  return await new Promise<ClaudeCodeCommandList>((resolve, reject) => {
    let buffer = "";
    let settled = false;
    const finish = (error: Error | null, commands?: ClaudeCodeCommand[]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // Claude Code exits once its input closes; the kill is for one that doesn't.
      child.end();
      setTimeout(() => child.kill(), 2_000).unref?.();
      if (error) reject(error);
      else resolve({ installed: true, commands: commands ?? [] });
    };
    const timer = setTimeout(
      () => finish(new ClaudeCodeCommandsError("Claude Code did not list its commands in time.")),
      LIST_TIMEOUT_MS,
    );
    child.onStdout((chunk) => {
      if (settled) return;
      buffer += chunk;
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        try {
          const commands = readInitializeAnswer(line);
          if (commands) return finish(null, commands);
        } catch (error) {
          return finish(error instanceof Error ? error : new ClaudeCodeCommandsError(String(error)));
        }
        newline = buffer.indexOf("\n");
      }
      if (buffer.length > MAX_LINE) finish(new ClaudeCodeCommandsError("Claude Code's answer was too long."));
    });
    void child.done.then((code) => {
      // An answer without a trailing newline still counts.
      if (!settled && buffer.trim()) {
        try {
          const commands = readInitializeAnswer(buffer.trim());
          if (commands) return finish(null, commands);
        } catch (error) {
          return finish(error instanceof Error ? error : new ClaudeCodeCommandsError(String(error)));
        }
      }
      finish(new ClaudeCodeCommandsError(`Claude Code stopped before it listed its commands (exit ${code ?? "signal"}).`));
    });
    child.write(INITIALIZE_REQUEST);
  });
}

const cache = new Map<string, { at: number; value: ClaudeCodeCommandList }>();
const inFlight = new Map<string, Promise<ClaudeCodeCommandList>>();

/**
 * The commands this agent's Claude Code has. One listing at a time per agent,
 * and a second look within a minute reuses the first. Throws
 * `CliSignInError` for an agent that is not here or a sandbox that did not
 * start, and `ClaudeCodeCommandsError` when Claude Code did not answer.
 */
export async function listClaudeCodeCommands(env: RuntimeEnv, agentSlug: string): Promise<ClaudeCodeCommandList> {
  const cached = cache.get(agentSlug);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
  const pending = inFlight.get(agentSlug);
  if (pending) return pending;
  const next = runList(env, agentSlug)
    .then((value) => {
      cache.set(agentSlug, { at: Date.now(), value });
      return value;
    })
    .finally(() => inFlight.delete(agentSlug));
  inFlight.set(agentSlug, next);
  return next;
}

export function setClaudeCodeListSpawnerForTests(next: ListSpawner | null): void {
  spawner = next ?? realSpawner;
  cache.clear();
  inFlight.clear();
}
