import "server-only";

import { execFile } from "node:child_process";

import { parseClaudeAuthStatus, parseCliVersion } from "./claude-auth-status";
import { codexCliAccount } from "./codex-cli";
import { displayPath, findCliBinary } from "./find-cli";
import { bridgeRequest, hostBridge } from "./host-bridge";

/**
 * The coding tools a person already has on the machine a local edition runs
 * on: Codex and Claude Code. Settings → Providers shows what is installed and
 * who is signed in.
 *
 * This only asks each tool about itself (`codex app-server` → `account/read`,
 * `claude auth status`). It reads no sign-in file and stores nothing.
 */

export type LocalProviderState =
  /** Installed and signed in to a ChatGPT or Claude plan. */
  | "plan"
  /** Signed in another way: an API key, or a cloud provider. */
  | "other-sign-in"
  | "signed-out"
  | "not-installed"
  /** Installed, but it did not answer. */
  | "error";

export type LocalProvider = {
  state: LocalProviderState;
  /** Where the tool is, written with `~` for the home folder. */
  path: string | null;
  version: string | null;
  email: string | null;
  planType: string | null;
  /** Why the check failed, when `state` is "error". */
  detail: string | null;
};

export type LocalProviders = { codex: LocalProvider; claudeCode: LocalProvider };

const CHECK_TIMEOUT_MS = 15_000;
const NOTHING = { path: null, version: null, email: null, planType: null, detail: null } as const;

async function codexProvider(): Promise<LocalProvider> {
  const account = await codexCliAccount();
  if (account.available) {
    return { ...NOTHING, state: "plan", path: account.path, version: account.version, email: account.email, planType: account.planType };
  }
  const found = { ...NOTHING, path: account.path ?? null, version: account.version ?? null };
  switch (account.reason) {
    case "signed-out":
      return { ...found, state: "signed-out" };
    case "not-chatgpt":
      return { ...found, state: "other-sign-in" };
    case "error":
      return { ...found, state: "error", detail: account.detail ?? null };
    default:
      return { ...NOTHING, state: "not-installed" };
  }
}

/** Run a tool and keep what it printed, whatever its exit code: a signed-out `claude auth status` exits 1 and still answers. */
function run(binary: string, args: string[]): Promise<{ stdout: string; error: string | null }> {
  return new Promise((resolve) => {
    execFile(binary, args, { timeout: CHECK_TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      resolve({ stdout: String(stdout ?? ""), error: err ? err.message.split("\n")[0] : null });
    });
  });
}

type ClaudeRun = { path: string; stdout: string; error: string | null };

/** Run Claude Code with `args`: here, or on the Mac through the host bridge. Null when it is not installed. */
async function runClaude(args: string[]): Promise<ClaudeRun | null> {
  if (hostBridge()) {
    const answer = await bridgeRequest<{ installed: boolean; path?: string; stdout?: string }>("/host/run", {
      tool: "claude",
      args,
    });
    if (!answer.installed) return null;
    return { path: answer.path ?? "claude", stdout: answer.stdout ?? "", error: null };
  }
  const binary = await findCliBinary("claude", process.env.LOCAL_CLAUDE_BIN);
  if (!binary) return null;
  return { path: displayPath(binary), ...(await run(binary, args)) };
}

async function claudeCodeProvider(): Promise<LocalProvider> {
  const [versionRun, statusRun] = await Promise.all([runClaude(["--version"]), runClaude(["auth", "status", "--json"])]);
  if (!versionRun || !statusRun) return { ...NOTHING, state: "not-installed" };
  const found = { ...NOTHING, path: statusRun.path, version: parseCliVersion(versionRun.stdout) };
  const status = parseClaudeAuthStatus(statusRun.stdout);
  if (!status) {
    return { ...found, state: "error", detail: statusRun.error ?? "Claude Code did not say who is signed in." };
  }
  if (!status.signedIn) return { ...found, state: "signed-out" };
  return {
    ...found,
    state: status.plan ? "plan" : "other-sign-in",
    email: status.email,
    planType: status.planType,
  };
}

export async function localProviders(): Promise<LocalProviders> {
  const [codex, claudeCode] = await Promise.all([codexProvider(), claudeCodeProvider()]);
  return { codex, claudeCode };
}
