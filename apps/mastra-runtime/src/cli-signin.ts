/**
 * A coding tool's OWN sign-in, run on this agent computer for a person who
 * pressed a button.
 *
 * Claude Code and GitHub's `gh` each have a sign-in made for a machine with no
 * browser: the tool prints a link (and `gh` a one-time code), the person
 * approves on the vendor's own page, and the tool keeps the resulting sign-in
 * in its own files and renews it itself. This module starts
 * that command, hands what it prints back unchanged, and passes it the one
 * line Claude Code asks for. That is all it does:
 *
 *   - Nothing is collected or stored by us. No token passes through here, and
 *     nothing is sent to the control plane. The only thing a person types is
 *     the one-time code Claude Code asks for, which goes straight to the
 *     tool's stdin and is kept nowhere.
 *   - The tool's own words reach the person unchanged, including any warning
 *     of its own. We add no link and no code of our own.
 *   - The command is the vendor's unmodified binary, started here directly
 *     and not through the `claude` front agents' commands use.
 *
 * Whose sign-in. Both are signed in per AGENT, in the same config home the
 * agent's own commands read (config.ts), so the agent that was connected is
 * the only one that can use it.
 *
 * Where it is offered. The web app offers these sign-ins in the Mac app only;
 * an agent computer in the cloud keeps its stored connections
 * (docs/coding-tool-sign-in.md).
 *
 * Where it runs. With the command sandbox on, the sign-in runs inside its own
 * sandbox that holds nothing but that one config folder, so the tool cannot
 * read an agent's files or another sign-in. With the sandbox asked for but
 * broken, nothing runs (as for agent commands).
 *
 * One sign-in runs at a time per tool and agent. It ends when the tool exits,
 * when the person cancels, or after `SIGN_IN_TIMEOUT_MS`.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  AgentConfigLinkError,
  agentOwnFolder,
  agentOwnFolderOfConfigHome,
  ensurePlainFolderSync,
  isAgentConfigFileSync,
  PinHoldFullError,
  pinPlainFolderSync,
  readAgentConfigFileSync,
  removeAgentConfigFileSync,
  writeAgentConfigFileSync,
  type PinnedFolder,
} from "./agent-config-file.js";
import { BWRAP, commandMode, commandSandboxArgs } from "./command-sandbox.js";
import { agentClaudeHome, agentGithubConfigHome, type RuntimeEnv } from "./config.js";

export const CLI_SIGN_IN_KINDS = ["claude-code", "github"] as const;
export type CliSignInKind = (typeof CLI_SIGN_IN_KINDS)[number];

export const CLI_SIGN_IN_ACTIONS = ["status", "start", "input", "cancel", "signout"] as const;
export type CliSignInAction = (typeof CLI_SIGN_IN_ACTIONS)[number];

export const SIGN_IN_TIMEOUT_MS = 16 * 60 * 1000;
const STATUS_TIMEOUT_MS = 30_000;
const OUTPUT_MAX_CHARS = 6_000;

export type CliAccount = {
  /** Who is signed in, as the tool names them: an email or a user name. */
  name: string | null;
  /** The plan the tool reports ("max", "plus", …), when it reports one. */
  plan: string | null;
};

type StatusRead = { signedIn: boolean | null; account: CliAccount | null };

/** One run of the tool with these arguments, to completion. */
type RunTool = (args: string[]) => Promise<{ output: string; code: number | null }>;

type Driver = {
  kind: CliSignInKind;
  /** True when the tool asks for a line on stdin after the person approves. */
  takesCode: boolean;
  /** The vendor's own binary, or null when it is not on this agent computer. */
  binary: (env: RuntimeEnv) => string | null;
  /** The folder the tool keeps its sign-in in. The only folder the sign-in can write. */
  home: (env: RuntimeEnv, slug: string) => string;
  /**
   * The file that exists exactly while the tool holds a sign-in MADE HERE.
   * Claude Code writes its own only through this relay. `gh` keeps its
   * sign-in in `hosts.yml`, which `github_pull_token` also writes from a
   * connection stored in the control plane, so for GitHub it is a marker this
   * relay writes after its own sign-in and removes on sign-out: a leftover
   * `hosts.yml` from a disconnected connection is never taken for a sign-in.
   */
  credentialFile: (home: string) => string;
  env: (home: string) => Record<string, string>;
  login: string[];
  status: string[];
  logout: string[];
  /** Run once after a sign-in succeeds. A failure is logged, not fatal. */
  afterLogin?: (run: RunTool, home: string) => Promise<void>;
  /** Run after the tool's own sign-out, whether or not it held a sign-in. */
  afterLogout?: (home: string) => void;
  readStatus: (output: string) => StatusRead;
};

/** Written into an agent's `gh` config folder while GitHub was signed in through this relay. */
const GITHUB_OWN_SIGN_IN_MARKER = ".signed-in-on-this-computer";

/** A git config file's text without its `[user]` section. */
export function withoutGitUserSection(text: string): string {
  const kept: string[] = [];
  let inUser = false;
  for (const line of text.split("\n")) {
    if (/^\s*\[/.test(line)) inUser = /^\s*\[user\]\s*$/i.test(line);
    if (!inUser) kept.push(line);
  }
  const rest = kept.join("\n");
  return rest && !rest.endsWith("\n") ? `${rest}\n` : rest;
}

// The tool's folder is one the agent's own commands can write, so this server
// never writes, reads or removes through a link there (agent-config-file.ts): a
// link planted as the marker used to have the next sign-in empty the file it
// pointed at, the agent computer's Keychain included.
function writeOwnFile(home: string, name: string, data: string): void {
  writeAgentConfigFileSync(agentOwnFolderOfConfigHome(home), join(home, name), data);
}

function removeOwnFile(home: string, name: string): void {
  removeAgentConfigFileSync(agentOwnFolderOfConfigHome(home), join(home, name));
}

/**
 * Whether the tool's sign-in file is there: a real file in the agent's real
 * folders. A link under its name is not one, wherever it leads, so it cannot
 * be used to ask this server whether some other file exists.
 */
function holdsCredential(driver: Driver, home: string): boolean {
  return isAgentConfigFileSync(agentOwnFolderOfConfigHome(home), driver.credentialFile(home));
}

function firstExisting(paths: string[]): string | null {
  return paths.find((path) => existsSync(path)) ?? null;
}

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

export const CLI_SIGN_IN_DRIVERS: Record<CliSignInKind, Driver> = {
  "claude-code": {
    kind: "claude-code",
    takesCode: true,
    binary: (env) => firstExisting([join(env.root, "opt", "claude-code", "node_modules", ".bin", "claude")]),
    home: (env, slug) => agentClaudeHome(env.root, slug),
    // Claude Code keeps a Linux sign-in in this file of its config dir.
    credentialFile: (home) => join(home, "config", ".credentials.json"),
    env: (home) => ({
      CLAUDE_CONFIG_DIR: join(home, "config"),
      DISABLE_AUTOUPDATER: "1",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    }),
    login: ["auth", "login"],
    status: ["auth", "status", "--json"],
    logout: ["auth", "logout"],
    // A token pasted earlier (tools/claude-code-cli.ts writes it to `token`)
    // wins over Claude Code's own sign-in in the `claude` front. Signing in
    // here, or signing out here, must not leave one behind to keep working.
    afterLogin: async (_run, home) => removeOwnFile(home, "token"),
    afterLogout: (home) => removeOwnFile(home, "token"),
    readStatus: (output) => {
      // `claude auth status --json` (checked on 2.1.322 and 2.1.325).
      const start = output.indexOf("{");
      const end = output.lastIndexOf("}");
      if (start < 0 || end <= start) return { signedIn: null, account: null };
      try {
        const status = JSON.parse(output.slice(start, end + 1)) as Record<string, unknown>;
        if (typeof status.loggedIn !== "boolean") return { signedIn: null, account: null };
        if (!status.loggedIn) return { signedIn: false, account: null };
        return { signedIn: true, account: { name: text(status.email), plan: text(status.subscriptionType) } };
      } catch {
        return { signedIn: null, account: null };
      }
    },
  },
  github: {
    kind: "github",
    takesCode: false,
    // Built into the image.
    binary: () => firstExisting(["/usr/bin/gh", "/usr/local/bin/gh"]),
    home: (env, slug) => agentGithubConfigHome(env.root, slug),
    credentialFile: (home) => join(home, GITHUB_OWN_SIGN_IN_MARKER),
    env: (home) => ({
      GH_CONFIG_DIR: home,
      GIT_CONFIG_GLOBAL: join(home, "gitconfig"),
      NO_COLOR: "1",
      GH_NO_UPDATE_NOTIFIER: "1",
    }),
    // `--web` with the host and protocol given asks nothing: it prints a
    // one-time code and github.com/login/device, then waits (checked on 2.104.0).
    login: ["auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--web", "--scopes", "workflow"],
    status: ["auth", "status", "--hostname", "github.com"],
    logout: ["auth", "logout", "--hostname", "github.com"],
    afterLogin: async (run, home) => {
      // This sign-in was made here: say so, before anything that can fail.
      writeOwnFile(home, GITHUB_OWN_SIGN_IN_MARKER, "");
      // `git` clone / fetch / push then sign in through `gh` (writes GIT_CONFIG_GLOBAL).
      const setup = await run(["auth", "setup-git", "--hostname", "github.com"]);
      if (setup.code !== 0) throw new Error("gh auth setup-git failed");
      // Commits carry the signed-in account's name, with GitHub's private
      // address. Rewritten on every sign-in: the account may be a different one.
      const who = await run(["api", "user", "--jq", '(.id|tostring) + " " + .login']);
      const match = who.output.trim().match(/^(\d+) ([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))$/);
      if (who.code !== 0 || !match) throw new Error("gh could not name the signed-in account");
      const [, id, login] = match;
      const existing = readAgentConfigFileSync(agentOwnFolderOfConfigHome(home), join(home, "gitconfig")) ?? "";
      writeOwnFile(
        home,
        "gitconfig",
        `${withoutGitUserSection(existing)}[user]\n\tname = ${login}\n\temail = ${id}+${login}@users.noreply.github.com\n`,
      );
    },
    afterLogout: (home) => removeOwnFile(home, GITHUB_OWN_SIGN_IN_MARKER),
    readStatus: (output) => {
      const account = output.match(/Logged in to github\.com (?:account|as) (\S+)/i)?.[1] ?? null;
      if (account) return { signedIn: true, account: { name: account, plan: null } };
      if (/not logged in|no accounts|failed to log in|token .* is invalid/i.test(output)) {
        return { signedIn: false, account: null };
      }
      return { signedIn: null, account: null };
    },
  },
};

type Child = {
  kill: () => void;
  write: (line: string) => void;
  /** Resolves with the exit code (null when killed or it could not start). */
  done: Promise<number | null>;
};

export type CliSpawner = (input: {
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  stdin: boolean;
  onOutput: (chunk: string) => void;
}) => Child;

const realSpawner: CliSpawner = ({ command, args, env, cwd, stdin, onOutput }) => {
  const child = nodeSpawn(command, args, { env, cwd, stdio: [stdin ? "pipe" : "ignore", "pipe", "pipe"] });
  child.stdout?.on("data", (chunk: Buffer) => onOutput(chunk.toString("utf8")));
  child.stderr?.on("data", (chunk: Buffer) => onOutput(chunk.toString("utf8")));
  child.stdin?.on("error", () => undefined);
  const done = new Promise<number | null>((resolve) => {
    child.on("error", (error) => {
      onOutput(`${error.message}\n`);
      resolve(null);
    });
    child.on("close", (code) => resolve(code));
  });
  return {
    kill: () => void child.kill("SIGTERM"),
    write: (line) => void child.stdin?.write(line),
    done,
  };
};

let spawner: CliSpawner = realSpawner;

type Session = {
  id: number;
  state: "running" | "succeeded" | "failed" | "cancelled";
  output: string;
  child: Child;
  timer: ReturnType<typeof setTimeout>;
};

const sessions = new Map<string, Session>();
let nextSessionId = 0;

/** Terminal colours and cursor moves, which a page can't show. */
export function plainOutput(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\r(?!\n)/g, "\n");
}

export type CliSignInView = {
  kind: CliSignInKind;
  /** False when the tool is not on this agent computer (install it under Settings → CLI). */
  installed: boolean;
  /** Null while a sign-in is running, or when the tool's status could not be read. */
  signedIn: boolean | null;
  account: CliAccount | null;
  /** The sign-in under way, or the one that just ended. */
  session: { state: Session["state"]; output: string; takesCode: boolean } | null;
};

export class CliSignInError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

type Target = { env: RuntimeEnv; driver: Driver; slug: string; home: string; key: string; binary: string | null };

function target(env: RuntimeEnv, kind: CliSignInKind, agentSlug: string | null): Target {
  const driver = CLI_SIGN_IN_DRIVERS[kind];
  if (!agentSlug) throw new CliSignInError(400, "agentSlug is required.");
  const slug = agentSlug;
  if (!existsSync(join(env.root, "agents", slug))) {
    throw new CliSignInError(404, "This agent is not on this agent computer.");
  }
  const home = driver.home(env, slug);
  return { env, driver, slug, home, key: `${kind}\n${slug}`, binary: driver.binary(env) };
}

/**
 * The command line for one run of the tool. With the command sandbox on, the
 * tool runs in a sandbox of its own that holds only its config folder.
 */
function invocation(t: Target, binary: string, args: string[]): { command: string; args: string[]; env: Record<string, string> } {
  const mode = commandMode(t.env);
  if (mode === "closed") {
    throw new CliSignInError(
      409,
      "Commands are off on this agent computer because its command sandbox did not start. Restart it from Settings → Overview, then try again.",
    );
  }
  const signInHome = join(t.home, ".signin-home");
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: signInHome,
    ...(process.env.MASTRA_ROOT ? { MASTRA_ROOT: process.env.MASTRA_ROOT } : {}),
    // Egress settings the agent computer itself runs with.
    ...Object.fromEntries(
      ["HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy", "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS"]
        .filter((name) => typeof process.env[name] === "string" && process.env[name])
        .map((name) => [name, process.env[name] as string]),
    ),
    ...t.driver.env(t.home),
  };
  // The tool runs with this folder as its own (the sandbox holds nothing
  // else) and its home inside it, so both must be the agent's real folders,
  // not links to another place. The agent's commands can write here, and the
  // sandbox binds the folder by path, so it is also told which folder this
  // was: re-pointed between this look and the bind, the tool does not start
  // (command-sandbox.ts `pinnedCommand`). It used to run on whatever the path
  // led to by then, another agent's sign-in folder for one.
  let pinned: PinnedFolder[];
  try {
    const own = agentOwnFolder(t.env.root, t.slug);
    const folder = pinPlainFolderSync(own, t.home, true);
    ensurePlainFolderSync(own, signInHome);
    pinned = folder ? [folder] : [];
  } catch (error) {
    if (error instanceof PinHoldFullError) {
      throw new CliSignInError(409, "Too many commands are starting on this agent computer at once. Try again in a moment.");
    }
    if (!(error instanceof AgentConfigLinkError)) throw error;
    throw new CliSignInError(
      409,
      "This agent's sign-in folder has been replaced with a link to another place, so nothing was started. Remove the link, then try again.",
    );
  }
  if (mode !== "sandboxed") return { command: binary, args, env };
  const hostTmp = join(tmpdir(), "agent-os-signin", t.driver.kind, t.slug);
  mkdirSync(hostTmp, { recursive: true, mode: 0o700 });
  return {
    command: BWRAP,
    args: commandSandboxArgs(
      // The tool's home was made above, through real folders. bwrap would make
      // it before the pinned folder is checked, in whatever the path led to.
      { root: t.env.root, agentRoot: t.home, home: signInHome, homeIsMade: true, hostTmp, projectDirs: [], pinned },
      [],
      [binary, ...args],
    ),
    env,
  };
}

async function runOnce(t: Target, args: string[], outputLimit = OUTPUT_MAX_CHARS): Promise<{ output: string; code: number | null }> {
  if (!t.binary) return { output: "", code: null };
  let output = "";
  const run = invocation(t, t.binary, args);
  const child = spawner({
    ...run,
    cwd: t.home,
    stdin: false,
    onOutput: (chunk) => {
      output = (output + chunk).slice(-outputLimit);
    },
  });
  const timer = setTimeout(() => child.kill(), STATUS_TIMEOUT_MS);
  try {
    const code = await child.done;
    return { output: plainOutput(output), code };
  } finally {
    clearTimeout(timer);
  }
}

async function readStatus(t: Target): Promise<StatusRead> {
  if (!t.binary) return { signedIn: false, account: null };
  // No sign-in file means signed out, with no need to start the tool.
  if (!holdsCredential(t.driver, t.home)) return { signedIn: false, account: null };
  try {
    const { output } = await runOnce(t, t.driver.status);
    // The file is there: an answer the tool gave that we cannot read stays
    // "unknown" (null) rather than becoming "signed out".
    return t.driver.readStatus(output);
  } catch (error) {
    if (error instanceof CliSignInError) throw error;
    console.warn(`[cli-signin] kind=${t.driver.kind} agent=${t.slug || "-"} status failed:`, error);
    return { signedIn: null, account: null };
  }
}

function view(t: Target, status: StatusRead): CliSignInView {
  const session = sessions.get(t.key);
  return {
    kind: t.driver.kind,
    installed: Boolean(t.binary),
    signedIn: status.signedIn,
    account: status.account,
    session: session ? { state: session.state, output: session.output, takesCode: t.driver.takesCode } : null,
  };
}

function start(t: Target): void {
  if (sessions.get(t.key)?.state === "running") return;
  if (!t.binary) throw new CliSignInError(409, "This tool is not installed on this agent computer yet.");
  const binary = t.binary;
  const run = invocation(t, binary, t.driver.login);
  const id = (nextSessionId += 1);
  const child = spawner({
    ...run,
    cwd: t.home,
    stdin: t.driver.takesCode,
    onOutput: (chunk) => {
      const current = sessions.get(t.key);
      if (current?.id === id) current.output = (current.output + plainOutput(chunk)).slice(-OUTPUT_MAX_CHARS);
    },
  });
  const session: Session = {
    id,
    state: "running",
    output: "",
    child,
    timer: setTimeout(() => child.kill(), SIGN_IN_TIMEOUT_MS),
  };
  sessions.set(t.key, session);
  console.log(`[cli-signin] kind=${t.driver.kind} agent=${t.slug || "-"} started`);
  void child.done
    .then(async (code) => {
      if (session.state !== "running") return;
      session.state = code === 0 ? "succeeded" : "failed";
      if (session.state !== "succeeded" || !t.driver.afterLogin) return;
      try {
        await t.driver.afterLogin((args) => runOnce(t, args), t.home);
      } catch (error) {
        console.warn(
          `[cli-signin] kind=${t.driver.kind} agent=${t.slug || "-"} after-login step failed:`,
          error instanceof Error ? error.message : error,
        );
      }
    })
    .catch(() => {
      if (session.state === "running") session.state = "failed";
    })
    .finally(() => {
      clearTimeout(session.timer);
      console.log(`[cli-signin] kind=${t.driver.kind} agent=${t.slug || "-"} ended state=${session.state}`);
    });
}

function stop(t: Target): void {
  const session = sessions.get(t.key);
  if (session?.state !== "running") return;
  session.state = "cancelled";
  session.child.kill();
}

/** One step of a sign-in. `agentSlug` is required for the per-agent tools. */
export async function cliSignIn(input: {
  env: RuntimeEnv;
  kind: CliSignInKind;
  agentSlug: string | null;
  action: CliSignInAction;
  /** `input`: the one-time code the tool asked for. */
  text?: string;
}): Promise<CliSignInView> {
  const t = target(input.env, input.kind, input.agentSlug);
  switch (input.action) {
    case "status": {
      // While the tool is mid sign-in its own status would only say "not yet".
      if (sessions.get(t.key)?.state === "running") return view(t, { signedIn: null, account: null });
      return view(t, await readStatus(t));
    }
    case "start": {
      if (sessions.get(t.key)?.state === "running") return view(t, { signedIn: null, account: null });
      // The page may not have known (the agent computer was asleep, or the
      // tool did not say): never start a sign-in over one that works.
      const current = await readStatus(t);
      if (current.signedIn === true) return view(t, current);
      start(t);
      return view(t, { signedIn: null, account: null });
    }
    case "input": {
      const session = sessions.get(t.key);
      const line = (input.text ?? "").trim();
      if (session?.state !== "running") throw new CliSignInError(409, "No sign-in is waiting for a code.");
      if (!t.driver.takesCode) throw new CliSignInError(400, "This sign-in takes no code here.");
      // One line, as typed at the tool's prompt. A line break would be a second answer.
      if (!line || /[\r\n]/.test(line) || line.length > 2_000) throw new CliSignInError(400, "That is not a code.");
      session.child.write(`${line}\n`);
      return view(t, { signedIn: null, account: null });
    }
    case "cancel":
      stop(t);
      return view(t, await readStatus(t));
    case "signout": {
      stop(t);
      sessions.delete(t.key);
      if (t.binary && holdsCredential(t.driver, t.home)) await runOnce(t, t.driver.logout);
      const after = await readStatus(t);
      // Only once the tool no longer holds the sign-in: a failed sign-out
      // keeps everything, so it still shows as signed in and can be retried.
      if (after.signedIn !== true) t.driver.afterLogout?.(t.home);
      return view(t, after.signedIn === true ? after : await readStatus(t));
    }
    default:
      throw new CliSignInError(400, "Unknown action.");
  }
}

/**
 * Whether the tool holds a sign-in of its own, without starting it. For the
 * agent tools that decide between this sign-in and a credential from the
 * control plane.
 */
export function hasCliSignIn(env: RuntimeEnv, kind: CliSignInKind, agentSlug: string | null): boolean {
  const driver = CLI_SIGN_IN_DRIVERS[kind];
  if (!agentSlug) return false;
  return holdsCredential(driver, driver.home(env, agentSlug));
}

/**
 * The command line that runs a tool for one agent the way its sign-in runs:
 * the vendor's own binary, in a sandbox of its own that holds only the tool's
 * config folder. Null when the tool is not on this agent computer. For other
 * one-off reads of the tool, like Claude Code's command list
 * (claude-code-commands.ts). Throws `CliSignInError` as a sign-in would.
 */
export function cliToolCommand(
  env: RuntimeEnv,
  kind: CliSignInKind,
  agentSlug: string | null,
  args: string[],
): { command: string; args: string[]; env: Record<string, string>; cwd: string } | null {
  const t = target(env, kind, agentSlug);
  if (!t.binary) return null;
  return { ...invocation(t, t.binary, args), cwd: t.home };
}

/** The Mac edition's GitHub connection lives here. Return only names from gh. */
export async function listGithubRepositories(env: RuntimeEnv, agentSlug: string, page: number) {
  if (!Number.isSafeInteger(page) || page < 1) throw new CliSignInError(400, "Invalid page.");
  const t = target(env, "github", agentSlug);
  if (!hasCliSignIn(env, "github", agentSlug)) return { connected: false, repositories: [] };
  const result = await runOnce(t, [
    "api", "--hostname", "github.com", `user/repos?sort=pushed&per_page=100&page=${page}`,
    "--jq", "map(.full_name)",
  ], 32_000);
  if (result.code !== 0) throw new Error("GitHub could not list repositories.");
  const names: unknown = JSON.parse(result.output);
  if (!Array.isArray(names) || names.length > 100 || !names.every((name) =>
    typeof name === "string" && /^[a-z\d][a-z\d_-]{0,99}\/(?!\.{1,2}$)[a-z\d._-]{1,100}$/i.test(name)
  )) throw new Error("Invalid GitHub repository list.");
  return { connected: true, repositories: names as string[] };
}

export function setCliSpawnerForTests(next: CliSpawner | null): void {
  spawner = next ?? realSpawner;
}

export function resetCliSignInForTests(): void {
  for (const session of sessions.values()) clearTimeout(session.timer);
  sessions.clear();
  spawner = realSpawner;
}
