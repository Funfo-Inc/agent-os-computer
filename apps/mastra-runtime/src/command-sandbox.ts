import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import {
  AgentConfigLinkError,
  agentOwnFolder,
  ensurePlainFolderSync,
  isAgentConfigFileSync,
  PinHoldFullError,
  pinPlainFolderSync,
  readAgentConfigFileSync,
  removeAgentConfigFileSync,
  writeAgentConfigFileSync,
  type PinnedFolder,
} from "./agent-config-file.js";
import { agentLarkConfigHome, sharedSkillsPath } from "./config.js";
import { LARK_BOT_TOKEN_FILE } from "./lark-bot-token.js";
import { agentLarkDataDir, ensureAgentLarkStore } from "./lark-store.js";
import { legacyRootLink } from "./root-move.js";
import { captureRuntimeMessage } from "./sentry.js";
import { scopeUserFolders, type WorkspaceScope } from "./workspace-scope.js";

/**
 * Per-agent command sandbox (`MASTRA_SANDBOX_ISOLATION=bwrap`).
 *
 * Every agent's shell commands share one uid on one volume, so without this a
 * command can read `data/mastra.db` (every member's conversations), the trace
 * store, the secrets store and every other agent's folder, including its CLI
 * sign-ins. This wraps each command (foreground AND `background: true`; both go
 * through Mastra's `wrapCommandForIsolation`) in bubblewrap with a private view
 * of the disk:
 *
 *   - the system (`/usr`, `/etc`, …) read-only;
 *   - a tmpfs over the whole volume, with only the agent's own folder and its
 *     Projects bound back read-write, and the volume-installed tool dirs
 *     read-only;
 *   - its own `/tmp` (kept across commands, per agent) and `/dev`;
 *   - its own pid namespace, so it cannot signal the server or other agents'
 *     processes, and orphans die with the command.
 *
 * Mastra's built-in bwrap arguments always mount a fresh procfs, which the cloud
 * host refuses (EPERM, verified 2026-06 and 2026-10). Bind-mounting the
 * host `/proc` and every other step here was probed on a live runtime on
 * 2026-10-23; see docs/runtime-sandbox-security.md. If bwrap is missing or
 * cannot start, `agentCommandSandbox` returns null and commands run exactly as
 * before, which is logged once.
 *
 * A visitor's turn that may run commands (visitor-turn.ts) gets a narrower
 * view: none of the agent's folder, only the visitor's own folder and a copy
 * of the agent's Lark bot config (`CommandSandboxPaths.visitor`). There is no
 * unsandboxed fallback for it: no sandbox, no commands (workspace.ts).
 *
 * bwrap binds by path and follows links in what it is told to bind. Some of
 * those paths are in places a command can write: a person's own commands
 * write `users/<person>/`, where a group conversation's folder is bound from,
 * and any member's command writes the agent's folder, where a visitor's
 * skills are bound from. A link left there took the next sandbox out of the
 * agent's folder: to the Keychain file, the conversations database, another
 * agent's sign-ins. So the server looks at each such folder through real
 * folders only and notes which folder it is (`CommandSandboxPaths.pinned`),
 * and the sandbox checks that it got those very folders before it runs
 * anything (`pinnedCommand`). Checking the path alone would not do: it can be
 * re-pointed between the check and the bind.
 */

/** Read-only system paths; anything missing is skipped. */
const SYSTEM_PATHS = ["/usr", "/bin", "/sbin", "/lib", "/lib64", "/etc", "/opt", "/ms-playwright"];

/**
 * Volume dirs holding installed CLIs and their skills. A tool installed onto
 * the volume must live under one of these to be reachable from a command.
 */
const VOLUME_TOOL_DIRS = ["bin", "opt", "sf-cli", "aws-cli", "skills", "plugins"];

export type CommandSandboxPaths = {
  /** The volume root (`MASTRA_ROOT`), hidden behind a tmpfs. */
  root: string;
  /** `<root>/agents/<slug>`: bound read-write. */
  agentRoot: string;
  /** Persistent per-agent HOME inside `agentRoot`. */
  home: string;
  /**
   * HOME is there already, so bwrap is not asked to make it. For a sandbox
   * whose `agentRoot` is itself pinned: bwrap makes folders before the pinned
   * check runs, and would make this one in whatever `agentRoot` led to.
   */
  homeIsMade?: boolean;
  /** Host dir bound as the command's `/tmp`. */
  hostTmp: string;
  /** Project bundles the agent is a member of: bound read-write. */
  projectDirs: string[];
  /**
   * The agent's lark-cli keyring (lark-store.ts): `source` is the store,
   * bound read-write at `target`, the `LARKSUITE_CLI_DATA_DIR` its commands get.
   */
  larkStore?: { source: string; target: string };
  /**
   * Per-request view (workspace-scope.ts): `users/` and `.home/` are masked
   * and only these dirs come back. Absent = the whole agent folder.
   */
  scoped?: { userDirs: string[] };
  /**
   * The folders bound above from a place a command can write, each as the
   * path it shows at inside the sandbox and the folder the server found there
   * (`pinnedCommand` checks them). Not read by `commandSandboxBwrapArgs`.
   */
  pinned?: PinnedFolder[];
  /**
   * A visitor's view (visitor-turn.ts `visitorCommandsAllowed`): the agent's
   * folder is NOT bound at all, and neither are its Projects or its lark-cli
   * keyring. What comes back is listed here and nothing else, so a sign-in or
   * a folder added to an agent later stays out without anyone excluding it:
   * the visitor's own `userDirs`, the scope's HOME, the agent's skills
   * read-only, and `larkConfig`, a private copy of the agent's lark-cli config
   * with its current bot token (`prepareVisitorLarkConfig`).
   */
  visitor?: {
    userDirs: string[];
    /** Null when the agent has no skills folder. */
    skillsDir: string | null;
    larkConfig?: { source: string; target: string };
  };
};

/** Why a sandbox was not built: said to whoever ran the command, so no path of the computer is in it. */
export class SandboxFolderError extends Error {
  /** `what`: the folder, as whoever reads this would name it. */
  constructor(what: string) {
    super(
      `This command was not run: ${what} is a link or a file where a folder belongs. Remove it, then run the command again.`,
    );
    this.name = "SandboxFolderError";
  }
}

/** The answer of a sandbox whose folders changed between the server's look and the command's start. */
const PIN_MISMATCH =
  "This command was not run: a folder it works in was replaced while the command was starting. Run it again.";

/**
 * Runs inside the sandbox, ahead of the command: `$1` is what `stat` must
 * print for the pinned folders, `$2` how many arguments of paths follow (one
 * path a line), and the rest is the command. One `stat` per argument of
 * paths, so a conversation of many people costs one process, not one each.
 */
const PIN_CHECK = [
  "want=$1; k=$2; shift 2",
  "got=",
  "IFS='",
  "'",
  "set -f",
  'while [ "$k" -gt 0 ]; do',
  '  got="$got$(/usr/bin/stat -c %d:%i -- $1 2>/dev/null)',
  '"',
  "  shift; k=$((k - 1))",
  "done",
  "unset IFS; set +f",
  `[ "$got" = "$want" ] || { printf '%s\\n' '${PIN_MISMATCH}' >&2; exit 126; }`,
  'exec "$@"',
].join("\n");

/** One argument holds at most this much of paths (Linux allows 128 KiB an argument). */
const PIN_ARG_MAX_BYTES = 64 * 1024;

/**
 * `argv`, run only where every pinned folder is the one the server looked
 * at: the tail of a bwrap command line, after `--`.
 *
 * bwrap has made its binds by the time this runs, and nothing in the sandbox
 * can change them. So a folder whose number here is the number the server
 * read is that folder, whatever was done to its path in between; with any
 * other number the bind went somewhere else and the command never starts.
 */
export function pinnedCommand(pinned: PinnedFolder[], argv: string[]): string[] {
  if (pinned.length === 0) return argv;
  const chunks: Array<{ paths: string[]; ids: string[]; bytes: number }> = [];
  for (const folder of pinned) {
    const bytes = Buffer.byteLength(folder.path) + 1;
    let last = chunks.at(-1);
    if (!last || last.bytes + bytes > PIN_ARG_MAX_BYTES) chunks.push((last = { paths: [], ids: [], bytes: 0 }));
    last.paths.push(folder.path);
    last.ids.push(folder.id);
    last.bytes += bytes;
  }
  return [
    "/bin/sh", "-c", PIN_CHECK, "agent-os-sandbox",
    chunks.map((chunk) => `${chunk.ids.join("\n")}\n`).join(""),
    String(chunks.length),
    ...chunks.map((chunk) => chunk.paths.join("\n")),
    ...argv,
  ];
}

/**
 * The whole bwrap argument list that runs `argv` in the sandbox `paths`
 * describes; `options` are more bwrap arguments, placed before the command.
 */
export function commandSandboxArgs(paths: CommandSandboxPaths, options: string[], argv: string[]): string[] {
  return [...commandSandboxBwrapArgs(paths), ...options, "--", ...pinnedCommand(paths.pinned ?? [], argv)];
}

export function commandSandboxBwrapArgs(paths: CommandSandboxPaths): string[] {
  const { root, hostTmp } = paths;
  return [
    "--unshare-user",
    "--unshare-pid",
    "--unshare-ipc",
    "--unshare-uts",
    "--unshare-cgroup-try",
    "--die-with-parent",
    // No controlling terminal: a command can't push input into the server's tty.
    "--new-session",
    ...SYSTEM_PATHS.flatMap((path) => ["--ro-bind-try", path, path]),
    // A private /dev, so /dev/shm is not shared with the browser or other agents.
    "--dev", "/dev",
    // The host procfs, recursively. A fresh procfs mount is refused here.
    "--bind", "/proc", "/proc",
    "--tmpfs", "/var/tmp",
    // Fallback if the per-agent dir is gone; the bind below replaces it.
    "--tmpfs", "/tmp",
    "--bind-try", hostTmp, "/tmp",
    // Hide the volume, then bring back only what this agent may touch.
    "--tmpfs", root,
    // Where the volume has moved off /home/mastra, the old path still leads to
    // it, as it does outside (root-move.ts): chats and tools wrote it out.
    ...legacyRootArgs(root),
    ...VOLUME_TOOL_DIRS.flatMap((dir) => ["--ro-bind-try", join(root, dir), join(root, dir)]),
    ...(paths.visitor ? visitorBinds(paths, paths.visitor) : agentBinds(paths)),
  ];
}

function legacyRootArgs(root: string): string[] {
  const legacy = legacyRootLink(root);
  return legacy ? ["--symlink", root, legacy] : [];
}

/** A visitor's turn: an empty agent folder with only the listed pieces in it. */
function visitorBinds(
  paths: CommandSandboxPaths,
  visitor: NonNullable<CommandSandboxPaths["visitor"]>,
): string[] {
  const { agentRoot, home } = paths;
  return [
    // The commands' working directory, empty on the volume's tmpfs.
    "--dir", agentRoot,
    ...(visitor.skillsDir ? ["--ro-bind-try", visitor.skillsDir, visitor.skillsDir] : []),
    ...visitor.userDirs.flatMap((dir) => ["--bind-try", dir, dir]),
    "--bind", home, home,
    ...(visitor.larkConfig ? ["--bind-try", visitor.larkConfig.source, visitor.larkConfig.target] : []),
  ];
}

/** A member's turn: the agent's own folder, its Projects and its Lark keyring. */
function agentBinds(paths: CommandSandboxPaths): string[] {
  const { agentRoot, home, projectDirs } = paths;
  return [
    "--bind", agentRoot, agentRoot,
    ...projectDirs.flatMap((dir) => ["--bind-try", dir, dir]),
    ...(paths.larkStore ? ["--bind-try", paths.larkStore.source, paths.larkStore.target] : []),
    ...(paths.scoped
      ? [
          // Only this person's or this conversation's part of users/, and only
          // this scope's HOME (prepared on the host before every command).
          "--tmpfs", join(agentRoot, "users"),
          ...paths.scoped.userDirs.flatMap((dir) => ["--bind-try", dir, dir]),
          "--tmpfs", join(agentRoot, ".home"),
          "--bind", home, home,
        ]
      : paths.homeIsMade
        ? []
        : // Recreated per command in case the agent deleted it.
          ["--perms", "0700", "--dir", home]),
  ];
}

export type AgentCommandSandbox = {
  /** Not a sandbox: see `UNWRAPPED_ARGS`. Commands go through `wrap`. */
  bwrapArgs: string[];
  /** HOME for the agent's commands. */
  home: string;
  /**
   * The full bwrap invocation for one command. The arguments are rebuilt every
   * time, so a conversation folder that appeared since (a new participant's)
   * is in view, and the Lark store bound is the one the agent's link names now.
   *
   * `purpose` is set on the sandbox as `AGENT_OS_SANDBOX` (`SANDBOX_PURPOSE_ENV`):
   * an agent's command (Mastra calls this with the command alone) or the
   * person's terminal (terminal-shell.ts). Read back from the sandbox's own
   * arguments, it tells a server an agent started, which stops by itself once
   * nothing uses it (preview-idle-stop.ts), from one the person started in
   * their terminal, which is theirs to stop.
   */
  wrap: (command: string, purpose?: SandboxPurpose) => { command: string; args: string[] };
};

/** What a sandbox from `agentCommandSandbox` runs: an agent's command, or the person's terminal. */
export type SandboxPurpose = "command" | "terminal";

/** The variable each such sandbox carries its purpose in, and the argument it is read back from. */
export const SANDBOX_PURPOSE_ENV = "AGENT_OS_SANDBOX";

/**
 * The bwrap arguments for one agent (and, with `scope`, one person or one
 * conversation), or null when the sandbox can't run here (then commands run
 * unsandboxed, as before).
 */
export function agentCommandSandbox(input: {
  root: string;
  slug: string;
  projectDirs: string[];
  scope?: WorkspaceScope;
  /**
   * A visitor's turn (`CommandSandboxPaths.visitor`). Needs a `scope` naming
   * the visitor: without one there is no folder to give them, so no sandbox.
   */
  visitor?: boolean;
}): AgentCommandSandbox | null {
  if (!commandSandboxAvailable()) return null;
  const agentRoot = join(input.root, "agents", input.slug);
  const { scope } = input;
  if (input.visitor && (!scope || scope.kind === "none")) return null;
  // A visitor's HOME and /tmp are their own, apart from the same person's as a
  // linked member: what a member's command left there is not a visitor's to read.
  const key = scope ? (input.visitor ? `visitor-${scope.key}` : scope.key) : null;
  const home = key ? join(agentRoot, ".home", key) : join(agentRoot, ".home");
  const hostTmp = key ? join(SANDBOX_TMP_ROOT, input.slug, key) : join(SANDBOX_TMP_ROOT, input.slug);
  const paths = (): CommandSandboxPaths => {
    const pinned: PinnedFolder[] = [];
    if (key) {
      // One of several under a folder the agent's unscoped view would hold, so
      // these two are bound as the folders found here, like the ones below.
      pinned.push(...preparedFolder(input.slug, join(SANDBOX_TMP_ROOT, input.slug), hostTmp, "/tmp", TMP_SHOWN));
      pinned.push(...preparedFolder(input.slug, agentRoot, home, home, inAgentFolderName(agentRoot, home)));
    } else {
      try {
        mkdirSync(hostTmp, { recursive: true, mode: 0o700 });
        mkdirSync(home, { recursive: true, mode: 0o700 });
      } catch (error) {
        console.error(`[command-sandbox] could not prepare dirs for ${input.slug}:`, error);
      }
    }
    const userFolders = scope ? inAgentFolder(agentRoot, () => scopeUserFolders(scope, agentRoot)) : [];
    pinned.push(...userFolders);
    const userDirs = userFolders.map((folder) => folder.path);
    if (input.visitor && scope) {
      const larkCopy = prepareVisitorLarkConfig(input.root, input.slug, `${hostTmp}-lark`);
      const larkTarget = agentLarkConfigHome(input.root, input.slug);
      if (larkCopy) pinned.push({ path: larkTarget, id: larkCopy.id });
      const larkConfig = larkCopy?.path ?? null;
      // Any member's command can write the agent's folder, a visitor's cannot:
      // a link left where the skills are must not show a visitor another place.
      const skills = inAgentFolder(agentRoot, () => {
        const path = sharedSkillsPath(input.root, input.slug);
        const folder = pinPlainFolderSync(agentRoot, path, false);
        if (!folder && lstatSync(path, { throwIfNoEntry: false })) throw new AgentConfigLinkError(path);
        return folder;
      });
      if (skills) pinned.push(skills);
      return {
        root: input.root,
        agentRoot,
        home,
        hostTmp,
        projectDirs: [],
        pinned,
        visitor: {
          userDirs,
          skillsDir: skills?.path ?? null,
          ...(larkConfig
            ? { larkConfig: { source: larkConfig, target: larkTarget } }
            : {}),
        },
      };
    }
    const larkStore = ensureAgentLarkStore(input.root, input.slug);
    return {
      root: input.root,
      agentRoot,
      home,
      hostTmp,
      projectDirs: input.projectDirs,
      pinned,
      ...(larkStore ? { larkStore: { source: larkStore, target: agentLarkDataDir(input.root, input.slug) } } : {}),
      ...(scope ? { scoped: { userDirs } } : {}),
    };
  };
  const wrap: AgentCommandSandbox["wrap"] = (command, purpose = "command") => {
    try {
      return {
        command: BWRAP,
        args: commandSandboxArgs(paths(), ["--setenv", SANDBOX_PURPOSE_ENV, purpose], ["sh", "-c", command]),
      };
    } catch (error) {
      if (error instanceof PinHoldFullError) return refusal(`This command was not run: ${error.message}. Run it again.`);
      if (!(error instanceof SandboxFolderError)) throw error;
      console.error(`[command-sandbox] ${input.slug}: ${error.message}`);
      return refusal(error.message);
    }
  };
  return {
    bwrapArgs: UNWRAPPED_ARGS,
    home,
    wrap,
  };
}

/**
 * bwrap by its full path. Started by name, it is looked up along the PATH of
 * the environment it is started with, and a stdio MCP server's saved
 * environment once was that environment: a PATH naming a folder an agent's
 * command wrote put a program of the agent's in bwrap's place, run by this
 * server, outside every sandbox.
 */
export const BWRAP = ["/usr/bin/bwrap", "/usr/local/bin/bwrap", "/bin/bwrap"].find((path) => existsSync(path)) ?? "bwrap";

/** Where `env` is: what puts a stdio server's own environment in place, after the check. */
const ENV_PROGRAM = "/usr/bin/env";

/**
 * What Mastra would hand bwrap by itself, were `wrap` not put in its place
 * (workspace.ts `withCommandWrap`). Only `wrap` builds the arguments for the
 * command at hand and checks the pinned folders, so a command that reached
 * bwrap any other way is refused by bwrap itself, as an option it does not
 * know, instead of running in a sandbox nobody checked.
 */
const UNWRAPPED_ARGS = ["--agent-os-sandbox-is-built-per-command"];

/** A command line that only says why the command was not run. No sandbox: it runs nothing of the agent's. */
function refusal(message: string): { command: string; args: string[] } {
  return { command: "/bin/sh", args: ["-c", 'printf "%s\\n" "$1" >&2; exit 126', "agent-os-sandbox", message] };
}

/**
 * Make `dir` below `base` through real folders only and say which folder it
 * is, shown inside the sandbox at `shownAt`. A link on the way refuses the
 * command, naming the folder as `shown`; any other failure is logged and the
 * command goes on without the folder, as it did before.
 */
function preparedFolder(slug: string, base: string, dir: string, shownAt: string, shown: string): PinnedFolder[] {
  try {
    const folder = pinPlainFolderSync(base, dir, true);
    return folder ? [{ path: shownAt, id: folder.id }] : [];
  } catch (error) {
    if (error instanceof AgentConfigLinkError) throw new SandboxFolderError(shown);
    console.error(`[command-sandbox] could not prepare ${dir} for ${slug}:`, error);
    return [];
  }
}

/** Run `read`, turning a link found in the agent's folder into the refusal the command gets. */
function inAgentFolder<T>(agentRoot: string, read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (!(error instanceof AgentConfigLinkError)) throw error;
    throw new SandboxFolderError(inAgentFolderName(agentRoot, error.path));
  }
}

/** A folder as the agent would name it: relative to its own folder, never the computer's path. */
function inAgentFolderName(agentRoot: string, path: string): string {
  const rel = relative(agentRoot, path);
  return rel && !rel.startsWith("..") ? `\`${rel}\` in this agent's folder` : "a folder of this agent";
}

/** The folder a sandbox gets as `/tmp`. It is this computer's own, so no agent can have put a link there. */
const TMP_SHOWN = "the command's temporary folder on this agent computer";

const SANDBOX_TMP_ROOT = join(tmpdir(), "agent-os-sandbox");

/** What a visitor's copy of the agent's lark-cli config holds: which app, and its bot token. */
const VISITOR_LARK_FILES = ["config.json", LARK_BOT_TOKEN_FILE];

/**
 * A visitor's own copy of the agent's lark-cli config, made again before every
 * command, or null when the agent has no lark-cli set up.
 *
 * It holds `config.json` (which app) and the bot token the agent computer
 * keeps (lark-bot-token.ts), and the sandbox shows it where the CLI looks for
 * its config. The keyring is not part of it, so the app's secret and any
 * personal sign-in on the agent stay out of a visitor's reach: `--as bot`
 * runs on the token alone, and `--as user` finds no sign-in (checked on
 * a live agent computer, 2026-11-17: a bot read succeeded with an empty keyring, and the
 * same read as a user answered `token_missing`).
 *
 * A copy rather than the folder itself: lark-cli writes logs and its own
 * state beside its config, and a visitor's command must not be able to change
 * the agent's. A token that is gone from the agent's config is removed from
 * the copy too.
 *
 * This runs in the server, writing into a folder a command could write to
 * (the copy sits beside the folder an unscoped sandbox gets as /tmp). So the
 * copy is reached through real folders only, each file is written new and
 * renamed into place (a link left under one of these names is replaced, never
 * followed), and the copy is pinned like every other folder the sandbox binds
 * (`id`), so one swapped for a link before the bind refuses the command.
 *
 * It reads from a folder any member's command can write, so only a real file
 * there is copied (agent-config-file.ts): a link left as `config.json` would
 * otherwise put a copy of whatever it points at, the conversations database
 * for one, in front of a visitor.
 */
export function prepareVisitorLarkConfig(
  root: string,
  slug: string,
  dest: string,
  /** A folder above `dest` no command can put a link in place of: the sandboxes' own folder for this agent. */
  base = join(SANDBOX_TMP_ROOT, slug),
): PinnedFolder | null {
  const own = agentOwnFolder(root, slug);
  const source = agentLarkConfigHome(root, slug);
  if (!isAgentConfigFileSync(own, join(source, "config.json"))) return null;
  try {
    ensurePlainFolderSync(base, dest);
    for (const name of VISITOR_LARK_FILES) {
      const to = join(dest, name);
      const text = readAgentConfigFileSync(own, join(source, name));
      if (text !== null) writeAgentConfigFileSync(base, to, text, 0o600);
      else removeAgentConfigFileSync(base, to);
    }
    return pinPlainFolderSync(base, dest, false);
  } catch (error) {
    if (error instanceof PinHoldFullError) throw error;
    console.error(`[command-sandbox] could not prepare a visitor's Lark config for ${slug}:`, error);
    return null;
  }
}

export type StdioServerSandbox = {
  /** HOME inside the sandbox: private to this server, kept across restarts. */
  home: string;
  /**
   * The full bwrap invocation that runs `command args…` in the sandbox, with
   * `env` as the server's whole environment. Throws `SandboxFolderError` when
   * the server's HOME or /tmp is a link.
   *
   * bwrap itself, and the check that runs before the server, start with this
   * server's own plain environment, never `env`: whatever a form or a plugin
   * saved there (`LD_PRELOAD`, `PATH`, …) would otherwise act on bwrap, which
   * runs outside the sandbox, or on the check. `env` is put in place by
   * `env -i` as the last step before the server starts.
   */
  wrap: (
    command: string,
    args: string[],
    cwd?: string,
    env?: Record<string, string>,
  ) => { command: string; args: string[] };
};

/** A name `env` takes as one variable: not empty, no `=`, no line break. */
export function isPlainEnvName(name: string): boolean {
  return name.length > 0 && !/[=\0\r\n]/.test(name);
}

/**
 * The sandbox for a stdio MCP server one of an agent's MCP connections starts
 * (mcp-live.ts), or null when the sandbox can't run here.
 *
 * A stdio MCP server is a command someone typed into a form, or one a plugin
 * shipped. Before this it was spawned by the server as the server: outside the
 * command sandbox, with the whole volume in reach (every member's
 * conversations, every agent's sign-ins, the secrets store). It now gets what
 * that agent's own commands get, and less: the same private view of the disk,
 * with NO person's folder in it (`users/` and `.home/` are empty), because the
 * process outlives a turn and serves whoever uses the agent next.
 *
 * `writableDirs` are bound read-write on top: a plugin's own data directory,
 * which its server is meant to keep state in.
 */
export function stdioServerSandbox(input: {
  root: string;
  slug: string;
  /** Names this server among the agent's (its HOME and /tmp are per key). */
  key: string;
  writableDirs?: string[];
}): StdioServerSandbox | null {
  if (!commandSandboxAvailable()) return null;
  const key = input.key.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 96) || "server";
  const agentRoot = join(input.root, "agents", input.slug);
  const home = join(agentRoot, ".home", `mcp-${key}`);
  const hostTmp = join(SANDBOX_TMP_ROOT, input.slug, `mcp-${key}`);
  return {
    home,
    wrap: (command, args, cwd, env) => {
      const pinned = [
        ...preparedFolder(input.slug, join(SANDBOX_TMP_ROOT, input.slug), hostTmp, "/tmp", TMP_SHOWN),
        ...preparedFolder(input.slug, agentRoot, home, home, inAgentFolderName(agentRoot, home)),
      ];
      const run = env
        ? [ENV_PROGRAM, "-i", "--", ...Object.entries(env).map(([name, value]) => `${name}=${value}`), command, ...args]
        : [command, ...args];
      return {
        command: BWRAP,
        args: commandSandboxArgs(
          { root: input.root, agentRoot, home, hostTmp, projectDirs: [], scoped: { userDirs: [] }, pinned },
          [...(input.writableDirs ?? []).flatMap((dir) => ["--bind-try", dir, dir]), "--chdir", cwd ?? agentRoot],
          run,
        ),
      };
    },
  };
}

let availability: { ok: boolean; reason: string } | null = null;

/** How many times the probe is run before the sandbox is given up on. */
const PROBE_ATTEMPTS = 3;

/**
 * Start one sandbox with the real argument shape, once per process. A runtime
 * whose platform refuses any step falls back to unsandboxed commands instead
 * of failing every command.
 *
 * That fallback takes away every boundary the sandbox gives (an agent's
 * folder, each person's folder, the server's own secrets), for the life of the
 * process, so it must not happen over a hiccup and must not happen quietly:
 * the probe is tried `PROBE_ATTEMPTS` times before it counts as failed, and a
 * failure is reported as an error, not only logged. `/health` shows
 * `commandSandbox: "unavailable"` for as long as it lasts.
 */
export function commandSandboxAvailable(probe: () => { ok: boolean; reason: string } = probeCommandSandbox): boolean {
  if (!availability) {
    let result = probe();
    for (let attempt = 1; !result.ok && attempt < PROBE_ATTEMPTS && retryable(result.reason); attempt += 1) {
      console.error(`[command-sandbox] probe failed (attempt ${attempt} of ${PROBE_ATTEMPTS}): ${result.reason}`);
      result = probe();
    }
    availability = result;
    if (availability.ok) console.log("[command-sandbox] active: agent commands run in bwrap");
    else {
      console.error(`[command-sandbox] UNAVAILABLE: ${availability.reason}`);
      // A development machine that isn't Linux never has it; that is not news.
      if (retryable(availability.reason)) {
        captureRuntimeMessage("command sandbox unavailable", {
          reason: availability.reason,
        });
      }
    }
  }
  return availability.ok;
}

/** A platform that can never run the sandbox is not worth a second try. */
function retryable(reason: string): boolean {
  return !reason.startsWith("unsupported platform");
}

/**
 * What an agent's commands get on this computer.
 *
 *  - `off`: no sandbox was asked for. Commands run as they always did.
 *  - `sandboxed`: asked for, and it works.
 *  - `closed`: asked for, and it cannot start. Agents get no commands and no
 *    file tools until the server starts with a working sandbox. Running them
 *    without it would remove, quietly and for the life of the process, every
 *    boundary this computer was set up to have: an agent's folder, each
 *    person's folder inside it, and the server's own secrets, which any
 *    command could then read.
 *  - `unsandboxed`: asked for, cannot start, and the operator chose
 *    `MASTRA_SANDBOX_FAIL_OPEN=1`. Commands run without it, as before 0.283.0.
 */
export type CommandMode = "off" | "sandboxed" | "closed" | "unsandboxed";

export function commandMode(
  env: { sandboxIsolation: "none" | "bwrap" | "uid"; sandboxFailOpen?: boolean },
  available: () => boolean = commandSandboxAvailable,
): CommandMode {
  if (env.sandboxIsolation !== "bwrap") return "off";
  if (available()) return "sandboxed";
  return env.sandboxFailOpen ? "unsandboxed" : "closed";
}

/**
 * The line an agent gets each turn while its commands are off, so it can say
 * what is wrong instead of guessing why its tools are gone.
 */
export const COMMANDS_OFF_NOTE =
  "- commands and files: unavailable on this agent computer right now. Its command sandbox did not start, so you cannot run commands or open files in this turn. Say so plainly, and suggest that an owner or admin restart the agent computer from Settings → Overview.";

/** For ops/status: whether commands are sandboxed and why not. */
export function commandSandboxStatus(): { ok: boolean; reason: string } | null {
  return availability;
}

function probeCommandSandbox(): { ok: boolean; reason: string } {
  if (process.platform !== "linux") return { ok: false, reason: `unsupported platform ${process.platform}` };
  let scratch: string | null = null;
  try {
    scratch = mkdtempSync(join(tmpdir(), "agent-os-sandbox-probe-"));
    const root = join(scratch, "volume");
    const agentRoot = join(root, "agents", "probe");
    const hostTmp = join(scratch, "tmp");
    const own = join(agentRoot, "users", "a");
    const other = join(agentRoot, "users", "b");
    const home = join(agentRoot, ".home", "p-a");
    const larkStore = { source: join(root, ".lark-data", "stores", "agent-probe"), target: agentLarkDataDir(root, "probe") };
    for (const dir of [other, join(root, "data"), larkStore.source]) mkdirSync(dir, { recursive: true });
    // The real argument shape, scoped to person "a": its folder, HOME and /tmp
    // bound as the folders found here, which the sandbox checks before the
    // command (`pinnedCommand`). A computer where that check cannot pass must
    // show up here, once, and not as every command refused.
    const pinned = [
      ...preparedFolder("probe", scratch, hostTmp, "/tmp", TMP_SHOWN),
      ...preparedFolder("probe", agentRoot, home, home, inAgentFolderName(agentRoot, home)),
      ...preparedFolder("probe", agentRoot, own, own, inAgentFolderName(agentRoot, own)),
    ];
    if (pinned.length !== 3) return { ok: false, reason: "the probe's own folders could not be made" };
    const paths: CommandSandboxPaths = {
      root, agentRoot, home, hostTmp, projectDirs: [], larkStore, scoped: { userDirs: [own] }, pinned,
    };
    // The agent folder, this person's folder, its Lark store and /tmp are
    // writable; another person's folder and the rest of the volume are gone.
    const check =
      `touch "${agentRoot}/ok" && touch "${own}/ok" && touch "${larkStore.target}/ok" && touch /tmp/ok` +
      ` && test -d /proc/self && ! test -e "${other}" && ! test -e "${root}/data"`;
    const result = spawnSync(BWRAP, commandSandboxArgs(paths, [], ["sh", "-c", check]), {
      encoding: "utf8",
      timeout: 10_000,
      // The same bare env Mastra gives real commands. The server's own env
      // carries LD_PRELOAD=agent-os-nodumpable.so, and a non-dumpable bwrap
      // can't write its uid map ("setting up uid map: Permission denied"),
      // which failed this probe on every cloud-hosted box.
      env: { PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin" },
    });
    if (result.error) return { ok: false, reason: result.error.message };
    if (result.status !== 0) {
      return { ok: false, reason: `probe exited ${result.status}: ${(result.stderr || result.stdout).trim().slice(0, 300)}` };
    }
    return { ok: true, reason: "probe passed" };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }
}

/** Test seam: forget the cached probe result. */
export function resetCommandSandboxProbeForTests(): void {
  availability = null;
}
