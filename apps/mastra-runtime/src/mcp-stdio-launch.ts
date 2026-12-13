// How a stored stdio MCP server is actually started.
//
// Kept apart from mcp-live.ts so the decision is testable without an MCP
// client: given a stored server (a command, its arguments, an environment, an
// optional working directory) and the agent it is for, what does the server
// process get to run as?

import {
  commandSandboxAvailable,
  isPlainEnvName,
  SandboxFolderError,
  stdioServerSandbox,
  type StdioServerSandbox,
} from "./command-sandbox.js";
import { pluginDataPath, pluginInstallPath } from "./config.js";

export type StdioServerConfig = {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
};

export type StdioLaunch =
  | { ok: true; sandboxed: boolean; command: string; args: string[]; env?: Record<string, string>; cwd?: string }
  | { ok: false; reason: string };

type Deps = {
  sandboxAvailable?: () => boolean;
  sandboxFor?: typeof stdioServerSandbox;
  /**
   * True when a sandbox was asked for and commands are off because it cannot
   * start (command-sandbox.ts `commandMode` is `closed`).
   */
  commandsOff?: boolean;
};

/**
 * The launch for one stdio MCP server.
 *
 *  - On a computer whose command sandbox is on, the server runs INSIDE the
 *    agent's sandbox (command-sandbox.ts `stdioServerSandbox`). No agent to
 *    scope it to means no launch: an unscoped process would see the volume.
 *  - On a computer with no sandbox, it starts as before. Nothing is lost
 *    there: that computer's agent commands are not confined either, so the
 *    server could do nothing a command could not.
 *  - On a computer whose sandbox was asked for and cannot start, agent
 *    commands are off, and so is this: a server is a command an agent chose.
 */
export function stdioServerLaunch(
  input: { root: string; agentSlug: string | null; clientId: string; serverName: string; server: StdioServerConfig },
  deps: Deps = {},
): StdioLaunch {
  const { server } = input;
  const args = server.args ?? [];
  const available = (deps.sandboxAvailable ?? commandSandboxAvailable)();
  if (!available) {
    if (deps.commandsOff) {
      return { ok: false, reason: "the command sandbox is unavailable on this agent computer, so local MCP servers are off" };
    }
    return { ok: true, sandboxed: false, command: server.command, args, env: server.env, cwd: server.cwd };
  }
  if (!input.agentSlug) {
    return { ok: false, reason: "a stdio MCP server needs an agent to run for" };
  }
  const bad = Object.keys(server.env ?? {}).find((name) => !isPlainEnvName(name));
  if (bad !== undefined) {
    return { ok: false, reason: `this server's settings name an environment variable that cannot be set (${JSON.stringify(bad)})` };
  }
  // `env` would read a command with `=` in it as one more variable.
  if (server.command.includes("=")) {
    return { ok: false, reason: "this server's command has an `=` in it, which a local MCP server's command may not have" };
  }
  const sandbox: StdioServerSandbox | null = (deps.sandboxFor ?? stdioServerSandbox)({
    root: input.root,
    slug: input.agentSlug,
    key: `${input.clientId}-${input.serverName}`,
    writableDirs: pluginDataDirs(input.root, server.env),
  });
  if (!sandbox) return { ok: false, reason: "the command sandbox could not start" };
  // What the server ran with before: the variables an MCP client passes on by
  // default, a HOME that exists in the sandbox (the default is this server's),
  // and its own saved environment over them.
  const serverEnv: Record<string, string> = { ...inheritedEnv(), HOME: sandbox.home, ...(server.env ?? {}) };
  let wrapped: ReturnType<StdioServerSandbox["wrap"]>;
  try {
    wrapped = sandbox.wrap(server.command, args, server.cwd, serverEnv);
  } catch (error) {
    if (!(error instanceof SandboxFolderError)) throw error;
    return { ok: false, reason: error.message };
  }
  return {
    ok: true,
    sandboxed: true,
    command: wrapped.command,
    args: wrapped.args,
    // Nothing of the saved environment for bwrap itself, which runs outside
    // the sandbox: the server gets it inside, after the check (`wrap`). The
    // client gives bwrap this server's own plain defaults.
    env: undefined,
    // bwrap changes directory itself (`--chdir`), inside the sandbox's view.
    cwd: undefined,
  };
}

/** The variables an MCP client passes on to a stdio server by default (the SDK's `getDefaultEnvironment`). */
const INHERITED_ENV = ["LOGNAME", "PATH", "SHELL", "TERM", "USER"] as const;

function inheritedEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of INHERITED_ENV) {
    const value = process.env[name];
    // The SDK skips exported shell functions the same way.
    if (value !== undefined && !value.startsWith("()")) env[name] = value;
  }
  return env;
}

const PLUGIN_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

/**
 * A plugin's own data directory, when this server is that plugin's: the
 * installer gives a plugin server `PLUGIN_ROOT` and `PLUGIN_DATA`
 * (agent-plugins.ts), and it is meant to keep state in the latter. Bound only
 * when both name the SAME plugin at the two paths the installer uses, so a
 * hand-written `PLUGIN_DATA=/home/mastra/data` binds nothing.
 */
export function pluginDataDirs(root: string, env: Record<string, string> | undefined): string[] {
  const pluginRoot = env?.PLUGIN_ROOT;
  const dataDir = env?.PLUGIN_DATA;
  if (!pluginRoot || !dataDir) return [];
  const name = pluginRoot.split("/").filter(Boolean).pop() ?? "";
  if (!PLUGIN_NAME_RE.test(name) || name.startsWith(".")) return [];
  if (pluginRoot !== pluginInstallPath(root, name)) return [];
  if (dataDir !== pluginDataPath(root, name)) return [];
  return [dataDir];
}
