import { createTool } from "@mastra/core/tools";
import { execFile, spawn } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

import {
  AgentConfigLinkError,
  PinHoldFullError,
  agentOwnFolder,
  ensurePlainFolderSync,
  listAgentFolderSync,
  openNewAgentFileSync,
  pinPlainFolderSync,
  readAgentConfigFileSync,
  removeAgentConfigFileSync,
  writeAgentConfigFileSync,
  type PinnedFolder,
} from "../agent-config-file.js";
import { BWRAP, commandMode, commandSandboxArgs } from "../command-sandbox.js";
import {
  agentCliRunDir,
  agentLarkConfigHome,
  legacyLarkConfigHome,
  runtimeRoot,
  sandboxIsolationFromEnv,
} from "../config.js";
import { channelLarkApp } from "../lark-secret-keys.js";
import { agentLarkDataDir, ensureAgentLarkStore } from "../lark-store.js";
import { VISITOR_TURN_CONTEXT_KEY } from "../visitor-turn.js";
import { currentAgentSlug } from "./agent-admin.js";
import { ASK_USER_DONE_STEP } from "./ask-user.js";
import { isRecord } from "./common.js";

// Re-exported: callers and tests import it from here (it lives in the leaf module so
// the agent shell's bot-token refresh can read it without importing this tool).
export { channelLarkApp };

/**
 * Lark authorization is a human-in-the-loop, multi-step browser flow:
 *
 *   1. `lark-cli config init --new --brand <brand>` — authorize the Lark app.
 *      Prints a verification URL and then BLOCKS, polling until the user
 *      finishes the in-browser app configuration, at which point it writes
 *      the config and exits.
 *   2. `lark-cli auth login --recommend` — authorize a user session. Same
 *      shape: prints a URL, blocks until the browser flow completes.
 *
 * The naive "run it and poll its output in a loop" approach is what caused
 * the `read ETIMEDOUT` failures: the agent sat in long silent model-reasoning
 * turns while waiting, and a retired provider's egress dropped the idle runtime->model
 * socket at ~70s — which also tore down the blocking `config init` process, so
 * the credentials were never captured.
 *
 * These two tools split that wait so nothing has to block the turn or hold a
 * resumable run open across a multi-minute (up to ~30m) human browser step:
 *
 *   - `lark_auth_setup` spawns the current stage's blocking command DETACHED
 *     so it outlives the turn, captures the verification URL, and returns it.
 *     The agent shows the URL/QR and then ENDS THE TURN — the detached process
 *     keeps polling Lark on its own until the user finishes in the browser.
 *   - `lark_auth_confirm` is a fast, NON-blocking status check the agent calls
 *     on a LATER turn, once the user says they have authorized. It just runs
 *     `config show` / `auth status` and reports whether the stage landed
 *     (`ok`) or is not detected yet (`pending`), plus the next stage.
 *
 * Why not Mastra `requireApproval` suspend/resume here: parking the run as
 * `waiting_approval` for the whole browser step coupled completion to a
 * resumable agentic-loop snapshot that had to survive tens of minutes of
 * redeploys / agent reloads / suspend-resume edge cases — `resumeStream()`
 * then failed with "could not find a suspended run". The auth itself never
 * needed the run parked (the detached CLI owns the wait), so we model the
 * "I've finished" step as an ordinary follow-up tool call instead.
 *
 * The agent loops setup -> (show URL, wait for the user) -> confirm -> next
 * stage until `ready`.
 *
 * Bot-first (2026-10-26): the bot identity is a finished setup. An agent with
 * its own Lark channel bot binds lark-cli to THAT app (no QR, no second app),
 * and a personal sign-in starts only on `userSignIn` — the agent sets it when
 * the person asked for something that needs their own account; the connect
 * card always does (a click is the ask). Before, every agent was walked from
 * the bot straight into a personal login, and a "give it bot permission" ask
 * minted a parallel app: one computer's SFA ended up with a channel bot that
 * received files and a lark-cli bot that could not fetch them (Lark 234040).
 */

export const LARK_AUTH_SETUP_TOOL_ID = "lark_auth_setup";
export const LARK_AUTH_CONFIRM_TOOL_ID = "lark_auth_confirm";

export const LARK_AUTH_SYSTEM_PROMPT = `Lark access is BOT-FIRST: this agent works in Lark as its own bot (the Lark app's identity), not as a person. Authorization runs through two tools. NEVER run \`lark-cli config init\`, \`lark-cli auth login\`, \`lark-cli auth qrcode\`, or any polling loop yourself through the shell — those long blocking waits time out the connection, and hand-running \`auth login\` is how scope requests end up malformed.

SETUP: call \`lark_auth_setup\` (pass \`brand: "lark"\` for international Lark, the default; only \`"feishu"\` for the China platform).
- \`status: "ready"\` — Lark is set up and the message names the bot app. Use \`--as bot\` in lark-cli commands. That is the whole setup: do not go on to a personal sign-in.
- \`status: "awaiting_authorization"\` (stage \`"config"\`: the agent has no Lark app yet) — call \`show_qr\` with the returned \`url\` (and \`user_code\` as \`code\`); the QR ONLY appears if you call \`show_qr\`, so do NOT draw an ASCII/text QR or paste the raw URL. Then call \`ask_user\` with a single option like "Done" (\`allow_free_text: false\`) so they click it when finished, and END YOUR TURN. When they answer, call \`lark_auth_confirm\` with \`stage: "config"\`; on \`status: "pending"\`, ask them to finish (same "Done" button) and confirm again.

WHEN THE BOT LACKS ACCESS — a \`--as bot\` command fails for a missing scope (e.g. "Access denied. One of the following scopes is required: [...]") or a document refuses the bot:
- Missing scope: the owner of the Lark app enables those scopes for the bot (app identity) in the Lark developer console and publishes a new version — scopes only take effect once a version is published. Name the scopes from the error and give the console link from \`lark_auth_setup\`'s message.
- A Base, Doc, Sheet or Wiki page the bot can't open: its owner adds the bot to it (「…」→ Add document app) with the access it needs.
- Never offer a personal sign-in as the workaround: tell the user what has to be enabled, and stop.

FILES PEOPLE SEND IN LARK are already downloaded for you: the message says "saved to workspace path: …". Read the file from there rather than fetching the message resource again with lark-cli.

PERSONAL SIGN-IN (only on request): when the person asks for something that needs THEIR OWN Lark account (their mail, calendar, chats or files) or asks to connect it. First warn them: the sign-in belongs to THIS agent, and everyone who can chat with it would act in Lark as them (send messages, read mail/calendar/Drive). If they still want it, call \`lark_auth_setup\` with \`sign_in_as_user: true\` and \`domains\` — capability areas from this exact list: approval, attendance, base, calendar, contact, docs, drive, event, im, mail, markdown, minutes, okr, sheets, slides, task, vc, wiki — covering everything the request needs, in ONE call (e.g. \`{ sign_in_as_user: true, domains: ["docs", "drive"] }\`). Do NOT invent scope strings like \`docs:docx\`; pass \`scopes\` only for an exact scope named in a permission error's \`missing\` list. Show the QR and the "Done" button as in SETUP, END YOUR TURN, then call \`lark_auth_confirm\` with the returned \`stage\`. On \`invalid_request\`, fix the domain names and retry; on \`needs_config\`, run SETUP first.

WHEN A PERSONAL SIGN-IN HAS ENDED: a \`--as user\` command that fails with \`need_user_authorization\` or \`no token in keychain\` for someone who had signed in means their sign-in on this agent is gone. Lark ends a sign-in that goes 7 days without use, and lark-cli removes one when Lark refuses to renew it; a line starting \`[Agent OS]\` in the command's output says which. Their Lark account and their permissions in Lark are unchanged. Say this plainly before anything else and offer to sign in again. Do not switch to \`--as bot\` without telling them: the bot is a different identity with different access. The exception is an \`[Agent OS]\` line saying the sign-in was put back: Lark refused one renewal and nothing was lost, so wait about 10 seconds, run the same command again, and do not ask anyone to sign in.`;

const execFileAsync = promisify(execFile);

const BRANDS = ["lark", "feishu"] as const;
type Brand = (typeof BRANDS)[number];

export type StageId = "config" | "login" | "permissions" | "ready";

// Capability areas a user can authorize in one request. Mirrors
// `lark-cli auth login --domain` (the CLI validates against this list); we
// pre-validate so a bad name returns a helpful error instead of a raw CLI
// failure. `all` is intentionally excluded — too broad to request blindly.
const LARK_DOMAINS = [
  "approval",
  "attendance",
  "base",
  "calendar",
  "contact",
  "docs",
  "drive",
  "event",
  "im",
  "mail",
  "markdown",
  "minutes",
  "okr",
  "sheets",
  "slides",
  "task",
  "vc",
  "wiki",
] as const;

// Match the verification URL the CLI prints for either platform.
const URL_RE = /https?:\/\/[^\s"'`]*(?:larksuite\.com|feishu\.cn)[^\s"'`]*/i;
const USER_CODE_RE = /user_code=([A-Za-z0-9-]+)/i;

function larkBin(): string {
  return join(runtimeRoot(), "bin", "lark-cli");
}

// Per-agent CLI isolation: each agent's lark-cli reads/writes its OWN config
// home and scratch dir, so one agent's Lark login is never shared with another.
// `slug` is the calling agent (resolved from tool context); when it can't be
// resolved we fall back to the legacy runtime-wide paths so nothing regresses.
function larkConfigHomeFor(slug: string | null): string {
  return slug ? agentLarkConfigHome(runtimeRoot(), slug) : legacyLarkConfigHome();
}

function larkEnv(slug: string | null): NodeJS.ProcessEnv {
  const home = larkConfigHomeFor(slug);
  // lark-cli resolves its config dir from LARKSUITE_CLI_CONFIG_DIR (fallback:
  // ~/.lark-cli — see larksuite/cli internal/core/workspace.go GetBaseConfigDir).
  // The LARK_CONFIG_HOME name this code exported historically was NEVER read
  // by the CLI, which silently pooled every agent's login in the shared
  // ~/.lark-cli. It stays exported only so anything else referencing the old
  // name sees the same per-agent path.
  const env: NodeJS.ProcessEnv = { ...process.env, LARKSUITE_CLI_CONFIG_DIR: home, LARK_CONFIG_HOME: home };
  // The secrets (app secret, user tokens) live in the CLI's data dir, not the
  // config home: the agent's own keyring (lark-store.ts), the same one its
  // shell commands get. Without a slug, the CLI's default shared store.
  if (slug) {
    ensureAgentLarkStore(runtimeRoot(), slug);
    env.LARKSUITE_CLI_DATA_DIR = agentLarkDataDir(runtimeRoot(), slug);
  }
  return env;
}

/**
 * How this server runs lark-cli for an agent: inside a sandbox of its own that
 * holds the agent's lark-cli config folder and its Lark keyring (lark-store.ts)
 * and nothing else of the volume.
 *
 * Both folders are the agent's to change: its commands write them. Run out
 * here, lark-cli followed whatever links a command left there, and every store
 * on the volume is reachable out here. A link in place of the keyring, or of
 * its files, had `auth status --verify` renew another agent's sign-in and save
 * the renewed token in this agent's keyring, where its commands read it. In
 * the sandbox such a link leads nowhere, as it does for the agent's own
 * commands.
 *
 * The config folder is checked to be a real folder and pinned (command-sandbox.ts
 * `pinnedCommand`), as the sign-in tools are (cli-signin.ts). Where commands
 * are off because the sandbox did not start, lark-cli does not start either;
 * where the operator turned the sandbox off, it runs as it did before.
 */
export type LarkCliRun = {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  /** Why lark-cli was not started; `command` then only prints this and exits 126. */
  refusal?: string;
};

/**
 * Thrown where lark-cli would have run but was refused (`LarkCliRun.refusal`).
 * Never read as "Lark is not set up": that answer starts a new app's QR.
 */
export class LarkCliRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LarkCliRefused";
  }
}

/** `larkCliRun`, or `LarkCliRefused` when it was refused. */
function larkCliRunOrThrow(slug: string | null, args: string[]): LarkCliRun {
  const run = larkCliRun(slug, args);
  if (run.refusal) throw new LarkCliRefused(run.refusal);
  return run;
}

export function larkCliRun(slug: string | null, args: string[]): LarkCliRun {
  const unsandboxed = { command: larkBin(), args, env: larkEnv(slug) };
  // The old runtime-wide paths are this server's own, not an agent's.
  if (!slug) return unsandboxed;
  const mode = commandMode({
    sandboxIsolation: sandboxIsolationFromEnv(process.env.MASTRA_SANDBOX_ISOLATION),
    sandboxFailOpen: process.env.MASTRA_SANDBOX_FAIL_OPEN === "1",
  });
  if (mode === "off" || mode === "unsandboxed") return unsandboxed;
  if (mode === "closed") {
    return larkRefusal(
      "Commands are off on this agent computer because its command sandbox did not start, so lark-cli was not started. Restart it from Settings → Overview, then try again.",
    );
  }
  const root = runtimeRoot();
  const own = agentOwnFolder(root, slug);
  const configHome = agentLarkConfigHome(root, slug);
  const home = join(configHome, ".home");
  const store = ensureAgentLarkStore(root, slug);
  if (!store) return larkRefusal("This agent's Lark keyring could not be prepared, so lark-cli was not started.");
  let pinned: PinnedFolder[];
  try {
    const folder = pinPlainFolderSync(own, configHome, true);
    ensurePlainFolderSync(own, home);
    pinned = folder ? [folder] : [];
  } catch (error) {
    if (error instanceof PinHoldFullError) {
      return larkRefusal("Too many commands are starting on this agent computer at once, so lark-cli was not started. Try again in a moment.");
    }
    if (error instanceof AgentConfigLinkError) {
      return larkRefusal(
        "This agent's Lark settings folder has been replaced with a link to another place, so lark-cli was not started. Remove the link, then try again.",
      );
    }
    throw error;
  }
  const hostTmp = join(tmpdir(), "agent-os-lark", slug);
  mkdirSync(hostTmp, { recursive: true, mode: 0o700 });
  return {
    command: BWRAP,
    args: commandSandboxArgs(
      {
        root,
        agentRoot: configHome,
        home,
        // Made above through real folders; bwrap would make it before the pinned folder is checked.
        homeIsMade: true,
        hostTmp,
        projectDirs: [],
        pinned,
        // The store is outside every agent's folder, so its path is this server's to trust.
        larkStore: { source: store, target: agentLarkDataDir(root, slug) },
      },
      [],
      [larkBin(), ...args],
    ),
    env: larkSandboxEnv(slug, home),
  };
}

/** A run that only says why lark-cli did not start (on stderr, exit 126). */
function larkRefusal(message: string): LarkCliRun {
  return {
    refusal: message,
    command: "/bin/sh",
    args: ["-c", 'printf "%s\\n" "$1" >&2; exit 126', "agent-os-sandbox", message],
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
  };
}

/**
 * What lark-cli gets in its sandbox: what an agent's own commands give it
 * (workspace.ts `agentCommandEnv`), and the egress settings the agent computer
 * runs with. Never the server's own environment, its secrets among them.
 */
function larkSandboxEnv(slug: string, home: string): NodeJS.ProcessEnv {
  const root = runtimeRoot();
  const configHome = agentLarkConfigHome(root, slug);
  return {
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: home,
    ...(process.env.MASTRA_ROOT ? { MASTRA_ROOT: process.env.MASTRA_ROOT } : {}),
    ...Object.fromEntries(
      ["HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy", "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS", "TZ", "LANG"]
        .filter((name) => typeof process.env[name] === "string" && process.env[name])
        .map((name) => [name, process.env[name] as string]),
    ),
    LARKSUITE_CLI_CONFIG_DIR: configHome,
    LARK_CONFIG_HOME: configHome,
    LARKSUITE_CLI_DATA_DIR: agentLarkDataDir(root, slug),
  };
}

/**
 * The agent's own folder, for the files kept here per agent: the commands of
 * that agent write it, so these files are read and written without following a
 * link (agent-config-file.ts). Null for the old runtime-wide paths.
 */
function ownFolderFor(slug: string | null): string | null {
  return slug ? agentOwnFolder(runtimeRoot(), slug) : null;
}

function readFileFor(slug: string | null, path: string): string | null {
  const own = ownFolderFor(slug);
  if (own) return readAgentConfigFileSync(own, path);
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function writeFileFor(slug: string | null, path: string, data: string): void {
  const own = ownFolderFor(slug);
  if (own) writeAgentConfigFileSync(own, path, data);
  else writeFileSync(path, data);
}

function removeFileFor(slug: string | null, path: string): void {
  const own = ownFolderFor(slug);
  if (own) removeAgentConfigFileSync(own, path);
  else rmSync(path, { force: true });
}

/**
 * Device-flow scratch (stage pid/log, pending permission request) lives INSIDE
 * the CLI config home under `run/` — it is lark-internal state, not agent work
 * product. It used to live in the agent workspace's visible `run/` dir, where
 * `lark-config.log` read as a misplaced config file in the workspace browser;
 * moving here also lets one wipe (`rm -rf` of the config home) reset
 * everything. Old locations are tidied best-effort on first use.
 */
function runDir(slug: string | null): string {
  const dir = join(larkConfigHomeFor(slug), "run");
  const own = ownFolderFor(slug);
  // Through real folders: a link at `.config/lark` or `run` refuses (AgentConfigLinkError).
  if (own) ensurePlainFolderSync(own, dir);
  else mkdirSync(dir, { recursive: true });
  const legacy = slug ? agentCliRunDir(runtimeRoot(), slug) : join(runtimeRoot(), "run");
  try {
    // Listed from the folder itself and removed one by one, never through a
    // link: a link at `run` once had this remove lark-* files wherever it led.
    for (const name of own ? (listAgentFolderSync(own, legacy) ?? []) : readdirSync(legacy)) {
      if (name.startsWith("lark-")) removeFileFor(slug, join(legacy, name));
    }
    rmdirSync(legacy); // only succeeds once empty — other tenants of run/ keep it
  } catch {
    /* best effort */
  }
  return dir;
}

function parseJsonRecord(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  // The CLI may print a banner / QR before the JSON; try whole-string first,
  // then fall back to the last balanced-looking JSON object on its own line.
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return isRecord(parsed) ? parsed : null;
  } catch {
    /* fall through */
  }
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(trimmed.slice(start, end + 1)) as unknown;
      return isRecord(parsed) ? parsed : null;
    } catch {
      /* ignore */
    }
  }
  return null;
}

/**
 * Run a fast, non-blocking `lark-cli` query (e.g. `config show`, `auth status`)
 * and return its parsed JSON. The CLI exits non-zero when "not configured", so
 * we read JSON from either stdout or the thrown error's captured output.
 */
async function larkQuery(
  args: string[],
  slug: string | null,
): Promise<Record<string, unknown> | null> {
  const run = larkCliRunOrThrow(slug, args);
  try {
    const { stdout } = await execFileAsync(run.command, run.args, {
      timeout: 15_000,
      maxBuffer: 1 << 20,
      env: run.env,
    });
    return parseJsonRecord(stdout);
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string };
    return parseJsonRecord(`${e?.stdout ?? ""}\n${e?.stderr ?? ""}`);
  }
}

/**
 * Tolerant "this step has already succeeded" check. The exact JSON shape of
 * `lark-cli config show` / `auth status` is version-dependent, so we look at
 * several signals instead of a single field:
 *   - an explicit `ok` boolean wins outright;
 *   - an explicit error / negative status string means "not done";
 *   - a positive status string or any identity-ish field means "done".
 */
function indicatesSuccess(result: Record<string, unknown> | null): boolean {
  if (!result) return false;
  if (result.ok === true) return true;
  if (result.ok === false) return false;
  const status =
    typeof result.status === "string" ? result.status.toLowerCase() : "";
  if (status) {
    if (/not |unconfig|unauth|logged out|logout|none|missing|expired|invalid|error|fail/.test(status)) {
      return false;
    }
    if (/configured|logged in|active|valid|ready|success|\bok\b/.test(status)) {
      return true;
    }
  }
  const err = result.error ?? result.err ?? result.errcode ?? result.code;
  if (err != null && err !== 0 && err !== "" && err !== "0") return false;
  for (const key of [
    "app_id",
    "appId",
    "app_token",
    "tenant_key",
    "tenantKey",
    "user_id",
    "userId",
    "account",
    "name",
    "config",
    "token",
    "access_token",
  ]) {
    if (result[key]) return true;
  }
  return false;
}

/**
 * The auth half of stage detection. lark-cli ≥1.0.68 reports per-identity
 * state (`identities.user.available/status`) and its TOP-LEVEL payload
 * carries `appId` even with no user logged in — which `indicatesSuccess`
 * reads as authenticated, so a logged-out agent showed "ready" forever
 * (the "disconnect does nothing" bug: logout worked, detection lied).
 * Trust `identities.user` when present; older CLIs fall back to the
 * multi-signal heuristic. Exported for tests.
 */
export function stageFromAuthStatus(
  auth: Record<string, unknown> | null,
): "ready" | "login" {
  const identities = auth?.identities;
  const user =
    identities && typeof identities === "object"
      ? (identities as Record<string, unknown>).user
      : undefined;
  if (user && typeof user === "object") {
    const u = user as { available?: unknown; status?: unknown };
    return u.available === true || /ready|logged.?in/i.test(String(u.status ?? ""))
      ? "ready"
      : "login";
  }
  return indicatesSuccess(auth) ? "ready" : "login";
}

async function detectStage(slug: string | null): Promise<StageId> {
  const config = await larkQuery(["config", "show"], slug);
  if (!indicatesSuccess(config)) return "config";
  const auth = await larkQuery(["auth", "status"], slug);
  return stageFromAuthStatus(auth);
}

/**
 * `identities.user` from `lark-cli auth status` for an agent: who signed it in
 * as themselves, and whether that sign-in still works. No network: only
 * `--verify` calls Lark. Null when the CLI didn't answer. Read by the sign-in
 * watch (lark-signin-watch.ts).
 */
export async function larkUserIdentity(slug: string): Promise<Record<string, unknown> | null> {
  const auth = await larkQuery(["auth", "status"], slug).catch((error: unknown) => {
    if (error instanceof LarkCliRefused) return null;
    throw error;
  });
  const identities = auth?.identities;
  const user = isRecord(identities) ? identities.user : null;
  return isRecord(user) ? user : null;
}

function stageCommand(stage: StageId, brand: Brand): string[] | null {
  if (stage === "config") return ["config", "init", "--new", "--brand", brand];
  if (stage === "login") return ["auth", "login", "--recommend"];
  return null;
}

function pidIsAlive(slug: string | null, pidFile: string): boolean {
  const text = readFileFor(slug, pidFile);
  if (text === null) return false;
  const pid = Number.parseInt(text.trim(), 10);
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readLog(slug: string | null, logFile: string): string {
  try {
    return readFileFor(slug, logFile) ?? "";
  } catch {
    return "";
  }
}

/**
 * Start the blocking stage command as a detached process (if one is not
 * already running for this stage) and poll its log for the verification URL.
 * Detaching is what lets the process keep polling Lark while the run is parked
 * waiting for the user's approval.
 */
async function spawnStageAndCaptureUrl(
  stage: StageId,
  brand: Brand,
  slug: string | null,
): Promise<{ url: string | null; userCode: string | null }> {
  const command = stageCommand(stage, brand);
  if (!command) return { url: null, userCode: null };

  const dir = runDir(slug);
  const logFile = join(dir, `lark-${stage}.log`);
  const pidFile = join(dir, `lark-${stage}.pid`);

  if (!pidIsAlive(slug, pidFile)) {
    const run = larkCliRunOrThrow(slug, command);
    // A new file in place of whatever is there: opened by path, a link left
    // under the log's name had lark-cli's output written wherever it led.
    const own = ownFolderFor(slug);
    const fd = own ? openNewAgentFileSync(own, logFile) : openSync(logFile, "w");
    try {
      const child = spawn(run.command, run.args, {
        detached: true,
        stdio: ["ignore", fd, fd],
        env: run.env,
      });
      // A missing/broken binary surfaces as an async 'error' event; without a
      // listener it becomes an uncaught exception in the server process. Log
      // it so the URL poll below times out into the normal "no URL captured"
      // message instead.
      child.on("error", (error) => {
        try {
          writeFileFor(slug, logFile, `spawn failed: ${String(error)}\n`);
        } catch {
          /* best effort */
        }
      });
      if (child.pid) writeFileFor(slug, pidFile, String(child.pid));
      child.unref();
    } finally {
      closeSync(fd);
    }
  }

  // Poll the log for up to ~18s for the printed URL. config init / auth login
  // emit it within a couple seconds; we keep a generous ceiling for cold CLIs.
  const deadline = Date.now() + 18_000;
  while (Date.now() < deadline) {
    const log = readLog(slug, logFile);
    const urlMatch = log.match(URL_RE);
    if (urlMatch) {
      const userCode = log.match(USER_CODE_RE)?.[1] ?? null;
      return { url: urlMatch[0], userCode };
    }
    await new Promise((resolve) => setTimeout(resolve, 600));
  }
  return { url: null, userCode: null };
}

// --- Permission grants (additional user scopes via the device flow) ---------
//
// `auth login --domain/--scope --no-wait` returns a verification URL + device
// code immediately (non-blocking); `auth login --device-code <code>` completes
// it on a later turn. We stash the device code on the volume so the confirm
// step (a separate turn) can finish the exchange.

const PERMISSION_STATE_FILE = "lark-permissions.json";

type PermissionRequest = { deviceCode: string; domains: string[]; scopes: string[] };

function permissionStatePath(slug: string | null): string {
  return join(runDir(slug), PERMISSION_STATE_FILE);
}

function savePermissionRequest(slug: string | null, state: PermissionRequest): void {
  writeFileFor(slug, permissionStatePath(slug), JSON.stringify(state));
}

function loadPermissionRequest(slug: string | null): PermissionRequest | null {
  try {
    const text = readFileFor(slug, permissionStatePath(slug));
    if (text === null) return null;
    const parsed = JSON.parse(text) as unknown;
    if (!isRecord(parsed) || typeof parsed.deviceCode !== "string") return null;
    return {
      deviceCode: parsed.deviceCode,
      domains: Array.isArray(parsed.domains) ? (parsed.domains as string[]) : [],
      scopes: Array.isArray(parsed.scopes) ? (parsed.scopes as string[]) : [],
    };
  } catch {
    return null;
  }
}

function clearPermissionRequest(slug: string | null): void {
  try {
    removeFileFor(slug, permissionStatePath(slug));
  } catch {
    /* already gone */
  }
}

/** Pull a string field from a record or its nested `data` object. */
function pickString(record: Record<string, unknown> | null, keys: string[]): string | null {
  const sources: Array<Record<string, unknown> | null> = [record];
  if (record && isRecord(record.data)) sources.push(record.data);
  for (const source of sources) {
    if (!source) continue;
    for (const key of keys) {
      const value = source[key];
      if (typeof value === "string" && value.length > 0) return value;
    }
  }
  return null;
}

/** Extract a human-readable error message from a CLI JSON error shape. */
function errorMessageFrom(record: Record<string, unknown> | null): string | null {
  if (!record) return null;
  const err = record.error;
  if (typeof err === "string" && err) return err;
  if (isRecord(err)) {
    const msg = pickString(err, ["message", "msg", "detail"]);
    if (msg) return msg;
  }
  return pickString(record, ["message", "msg"]);
}

type PermissionStart =
  | { ok: true; url: string; userCode: string | null; deviceCode: string }
  | { ok: false; invalidRequest: boolean; message: string };

/**
 * Start a non-blocking device-flow authorization for additional user scopes.
 * Returns the verification URL + device code, or a typed failure (an invalid
 * domain/scope request vs. a transient capture failure).
 */
async function startPermissionRequest(
  domains: string[],
  scopes: string[],
  slug: string | null,
): Promise<PermissionStart> {
  const args = ["auth", "login", "--no-wait", "--json"];
  if (domains.length > 0) args.push("--domain", domains.join(","));
  if (scopes.length > 0) args.push("--scope", scopes.join(" "));

  let output = "";
  const run = larkCliRunOrThrow(slug, args);
  try {
    const { stdout } = await execFileAsync(run.command, run.args, {
      timeout: 30_000,
      maxBuffer: 1 << 20,
      env: run.env,
    });
    output = stdout;
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string };
    output = `${e?.stdout ?? ""}\n${e?.stderr ?? ""}`;
  }

  const json = parseJsonRecord(output);
  const errMessage = errorMessageFrom(json);
  const haystack = `${errMessage ?? ""}\n${output}`;
  if (/invalid or malformed scope|unknown domain|invalid domain|not a valid (scope|domain)/i.test(haystack)) {
    return {
      ok: false,
      invalidRequest: true,
      message: errMessage ?? "The Lark CLI rejected the requested scopes/domains.",
    };
  }

  const url =
    pickString(json, [
      "verification_uri_complete",
      "verification_url",
      "verification_uri",
      "url",
    ]) ??
    output.match(URL_RE)?.[0] ??
    null;
  const deviceCode = pickString(json, ["device_code", "deviceCode"]);
  if (!url || !deviceCode) {
    return {
      ok: false,
      invalidRequest: false,
      message:
        errMessage ??
        "Started the authorization but could not read the verification URL / device code from lark-cli. Try again.",
    };
  }
  const userCode =
    pickString(json, ["user_code", "userCode"]) ?? output.match(USER_CODE_RE)?.[1] ?? null;
  return { ok: true, url, userCode, deviceCode };
}

/**
 * Human-readable identity of the Lark app this agent's lark-cli is configured
 * against ("<name> (<app_id>)"), so completion messages can tell the user
 * WHICH bot app the agent now acts through — each agent's CLI config can hold
 * a different app, and the app id is the unambiguous way to tell them apart.
 * Returns null when the config (or its shape) doesn't expose the app id.
 */
function describeCliApp(config: Record<string, unknown> | null): string | null {
  const appId = pickString(config, ["app_id", "appId"]);
  if (!appId) return null;
  // `config show` carries the human name as `profile` (app.ProfileName() —
  // falls back to the app id when unnamed, hence the !== guard).
  const name = pickString(config, ["app_name", "appName", "name", "profile"]);
  return name && name !== appId ? `${name} (${appId})` : appId;
}

/**
 * The bot's display name out of an `auth status --verify` payload
 * (`identities.bot.appName`), or null. This is the ONLY lark-cli surface
 * that carries the name: the generic `api` command's success envelope keeps
 * just the response's `data` field, and `bot/v3/info` returns its payload as
 * top-level `bot` — so `api GET /open-apis/bot/v3/info` prints `data: {}`
 * and can never yield the name. Exported for tests.
 */
export function appNameFromAuthStatus(
  status: Record<string, unknown> | null,
): string | null {
  const identities = status && isRecord(status.identities) ? status.identities : null;
  const bot = identities && isRecord(identities.bot) ? (identities.bot as Record<string, unknown>) : null;
  const name = typeof bot?.appName === "string" ? bot.appName.trim() : "";
  return name || null;
}

/**
 * "<app name> (<app id>)" for the status card, going one step beyond
 * `config show`: when the config carries no name, ask Lark itself
 * (`auth status --verify` → `identities.bot.appName`) and cache the answer
 * in the agent's config home so the network call happens once per app.
 */
async function resolveAppLabel(slug: string | null): Promise<string | null> {
  const config = await larkQuery(["config", "show"], slug);
  const labeled = describeCliApp(config);
  if (!labeled) return null;
  const appId = pickString(config, ["app_id", "appId"]);
  if (!appId || labeled !== appId) return labeled; // config already had a name
  const cachePath = join(larkConfigHomeFor(slug), "app-name.json");
  try {
    const cached = JSON.parse(readFileFor(slug, cachePath) ?? "null") as {
      appId?: string;
      name?: string;
    } | null;
    if (cached?.appId === appId && cached.name) return `${cached.name} (${appId})`;
  } catch {
    /* no cache yet */
  }
  const name = appNameFromAuthStatus(await larkQuery(["auth", "status", "--verify"], slug));
  if (!name) return appId;
  try {
    writeFileFor(slug, cachePath, JSON.stringify({ appId, name }));
  } catch {
    /* best effort */
  }
  return `${name} (${appId})`;
}

/** Suffix naming the connected app, or empty when it can't be resolved. */
async function connectedAppSuffix(slug: string | null): Promise<string> {
  const app = await resolveAppLabel(slug);
  return app ? ` This agent is connected to the Lark app: ${app} — tell the user this is the bot identity it acts through.` : "";
}

/** The user token's currently-granted scope names (empty when none/unknown). */
async function listUserScopes(slug: string | null): Promise<string[]> {
  const scopes = await larkQuery(["auth", "scopes"], slug);
  const list = scopes && Array.isArray(scopes.userScopes) ? (scopes.userScopes as unknown[]) : [];
  return list.filter((s): s is string => typeof s === "string");
}

/** Short summary of the user token's currently-granted scopes. */
async function describeUserScopes(slug: string | null): Promise<string> {
  const names = await listUserScopes(slug);
  return names.length > 0 ? names.join(", ") : "(none reported)";
}

const stageSchema = z.enum(["config", "login", "permissions", "ready"]);

// --- Programmatic facade -----------------------------------------------------
//
// The same start/confirm/status flow, callable OUTSIDE a tool context. The
// tools below delegate here, and the admin HTTP routes (server.ts
// /admin/lark/auth/*) call it with an explicit agent slug so the control
// plane's connect card can drive the identical state machine the in-chat flow
// uses — one implementation, two front doors.

export type LarkAuthStartResult = {
  stage: StageId;
  status:
    | "awaiting_authorization"
    | "ready"
    | "invalid_request"
    | "needs_config"
    | "cli_missing"
    /** A personal sign-in / user-scope grant asked for without `userSignIn`: nothing started. */
    | "user_sign_in_not_requested"
    /** lark-cli could not be started here right now (`LarkCliRefused`); the message says why. */
    | "unavailable";
  url: string | null;
  user_code: string | null;
  message: string;
};

export type LarkAuthConfirmResult = {
  stage: StageId;
  status: "ok" | "pending";
  next_stage: StageId;
  message: string;
};

export type LarkAuthStatusResult = {
  stage: StageId;
  cliInstalled: boolean;
  /** "<app name> (<app id>)" of the configured Lark app, when resolvable. */
  app: string | null;
  /** Granted user scopes; only populated once the stage is "ready". */
  userScopes: string[];
  /** Set when lark-cli could not be started here right now: why. `stage` then says nothing. */
  unavailable?: string;
};

/**
 * Point this agent's lark-cli at its channel bot: one bot that both receives
 * messages and acts, so files people send are fetchable and one Base share
 * covers everything. Non-interactive — the secret goes in on stdin, never argv.
 */
async function bindChannelApp(
  app: { appId: string; appSecret: string; brand: Brand },
  slug: string | null,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const run = larkCliRunOrThrow(slug, ["config", "init", "--app-id", app.appId, "--app-secret-stdin", "--brand", app.brand]);
  return new Promise((resolve) => {
    const child = spawn(run.command, run.args, { env: run.env, stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    child.stdout?.on("data", (chunk) => (output += String(chunk)));
    child.stderr?.on("data", (chunk) => (output += String(chunk)));
    const timer = setTimeout(() => child.kill(), 30_000);
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ ok: false, message: String(error) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve({ ok: true });
      const message = errorMessageFrom(parseJsonRecord(output)) ?? (output.trim().slice(-300) || `exit ${code}`);
      resolve({ ok: false, message });
    });
    child.stdin?.end(app.appSecret);
  });
}

function developerConsoleUrl(appId: string, brand: Brand): string {
  return `${brand === "feishu" ? "https://open.feishu.cn" : "https://open.larksuite.com"}/app/${appId}/auth`;
}

/**
 * What the agent is told once the bot identity works: which app it acts as,
 * where that app's scopes are managed, and that this is the whole setup.
 * Flags an agent whose lark-cli acts as a different app than its channel bot
 * (set up before bot-first): that bot can't fetch what people send the agent.
 */
async function botReadyMessage(slug: string | null): Promise<string> {
  const config = await larkQuery(["config", "show"], slug);
  const appId = pickString(config, ["app_id", "appId"]);
  const brand: Brand = pickString(config, ["brand"]) === "feishu" ? "feishu" : "lark";
  const label = (await resolveAppLabel(slug)) ?? appId ?? "its Lark app";
  const channel = channelLarkApp(slug);
  const parts = [
    `Lark is ready: this agent acts as its bot, ${label}. Use \`--as bot\`. That is the whole setup — no personal sign-in is needed.`,
  ];
  if (appId) {
    parts.push(
      `If a bot command fails for a missing scope, the app's owner enables it for the bot (app identity) at ${developerConsoleUrl(appId, brand)} and publishes a new version; a Base, Doc or Sheet the bot can't open needs the bot added to it (「…」→ Add document app).`,
    );
  }
  if (channel && appId && channel.appId !== appId) {
    parts.push(
      `Note: people message this agent through a different Lark bot (${channel.appId}) than the one its lark-cli acts as (${appId}), so lark-cli cannot fetch what they send, and documents must be shared with ${appId}. Tell the user; an admin can point lark-cli at the channel bot.`,
    );
  }
  return parts.join(" ");
}

const CLI_MISSING_MESSAGE =
  "lark-cli is not installed in this agent computer. Install the Lark tool (Integrations → Lark) first — the authorization flow cannot start without it.";

export async function larkAuthStart(
  slug: string | null,
  input: Parameters<typeof larkAuthStartUnchecked>[1],
): Promise<LarkAuthStartResult> {
  try {
    return await larkAuthStartUnchecked(slug, input);
  } catch (error) {
    if (!(error instanceof LarkCliRefused)) throw error;
    return { stage: "config", status: "unavailable", url: null, user_code: null, message: error.message };
  }
}

async function larkAuthStartUnchecked(
  slug: string | null,
  input: {
    brand?: string;
    domains?: string[];
    scopes?: string[];
    /** Start a PERSONAL sign-in / user-scope grant. Without it the bot identity is the finished setup. */
    userSignIn?: boolean;
  },
): Promise<LarkAuthStartResult> {
  const brand: Brand = input.brand === "feishu" ? "feishu" : "lark";
  const domains = input.domains ?? [];
  const scopes = input.scopes ?? [];

  if (!existsSync(larkBin())) {
    return {
      stage: "config",
      status: "cli_missing",
      url: null,
      user_code: null,
      message: CLI_MISSING_MESSAGE,
    };
  }

  // Permission grant: authorize additional user capabilities/scopes.
  if (domains.length > 0 || scopes.length > 0) {
    if (!input.userSignIn) {
      return {
        stage: "permissions",
        status: "user_sign_in_not_requested",
        url: null,
        user_code: null,
        message:
          "Not started: domains/scopes grant a PERSON's Lark account to this agent, and this agent works as its bot. " +
          "If a bot command failed for a missing scope, the fix is on the bot — its app owner enables the scope for the app identity and publishes a version (lark_auth_setup with no domains gives the console link); a document the bot can't open needs the bot added to it. " +
          "Only if the person asked for something that needs their own Lark account (after the warning), call lark_auth_setup again with sign_in_as_user: true.",
      };
    }
    const unknown = domains.filter(
      (domain) => !(LARK_DOMAINS as readonly string[]).includes(domain),
    );
    if (unknown.length > 0) {
      return {
        stage: "permissions",
        status: "invalid_request",
        url: null,
        user_code: null,
        message: `Unknown Lark domains: ${unknown.join(", ")}. Valid domains: ${LARK_DOMAINS.join(", ")}.`,
      };
    }
    if ((await detectStage(slug)) === "config") {
      return {
        stage: "permissions",
        status: "needs_config",
        url: null,
        user_code: null,
        message:
          "The Lark app is not configured yet, so user scopes cannot be requested. Run lark_auth_setup with no domains/scopes first to complete setup, then request the scopes again.",
      };
    }
    const started = await startPermissionRequest(domains, scopes, slug);
    if (!started.ok) {
      return {
        stage: "permissions",
        status: "invalid_request",
        url: null,
        user_code: null,
        message: started.invalidRequest
          ? `${started.message} Valid domains: ${LARK_DOMAINS.join(", ")}. Re-request using names from that list (and only exact scope strings you are sure of).`
          : started.message,
      };
    }
    savePermissionRequest(slug, { deviceCode: started.deviceCode, domains, scopes });
    const requested =
      [
        domains.length > 0 ? `domains: ${domains.join(", ")}` : null,
        scopes.length > 0 ? `scopes: ${scopes.join(", ")}` : null,
      ]
        .filter(Boolean)
        .join("; ") || "the requested capabilities";
    return {
      stage: "permissions",
      status: "awaiting_authorization",
      url: started.url,
      user_code: started.userCode,
      message: `Started Lark authorization for ${requested}. Call show_qr with this url, then ${ASK_USER_DONE_STEP}. When they answer, call lark_auth_confirm with stage="permissions".`,
    };
  }

  // First-time setup: config -> (bot ready) -> login only on request -> ready.
  const stage = await detectStage(slug);
  const channel = stage === "config" ? channelLarkApp(slug) : null;
  if (channel) {
    // The agent already has a Lark bot (its channel app): bind to it, no QR.
    // That completes the step on its own — a sign-in is a separate ask.
    const bound = await bindChannelApp(channel, slug);
    if (!bound.ok) {
      return {
        stage: "config",
        status: "needs_config",
        url: null,
        user_code: null,
        message: `Could not point this agent's Lark tool at its Lark bot (${channel.appId}): ${bound.message}. Tell the user; reconnecting the agent's Lark channel refreshes the bot's secret.`,
      };
    }
    return {
      stage: await detectStage(slug),
      status: "ready",
      url: null,
      user_code: null,
      message: await botReadyMessage(slug),
    };
  }
  if (stage === "login" && !input.userSignIn) {
    return { stage, status: "ready", url: null, user_code: null, message: await botReadyMessage(slug) };
  }
  if (stage === "ready") {
    return {
      stage,
      status: "ready",
      url: null,
      user_code: null,
      message: `Lark is already configured and logged in. No further setup is needed.${await connectedAppSuffix(slug)}`,
    };
  }
  const { url, userCode } = await spawnStageAndCaptureUrl(stage, brand, slug);
  const stageLabel = stage === "config" ? "app configuration" : "user login";
  return {
    stage,
    status: "awaiting_authorization",
    url,
    user_code: userCode,
    message: url
      ? `Started Lark ${stageLabel}. Call show_qr with this url to display it, then ${ASK_USER_DONE_STEP}. When they answer, call lark_auth_confirm with stage="${stage}".`
      : `Started Lark ${stageLabel} but no verification URL was captured yet. Wait a moment and call lark_auth_setup again, or check the workspace for the lark-cli output.`,
  };
}

export async function larkAuthConfirm(slug: string | null, stage: StageId): Promise<LarkAuthConfirmResult> {
  try {
    return await larkAuthConfirmUnchecked(slug, stage);
  } catch (error) {
    if (!(error instanceof LarkCliRefused)) throw error;
    return { stage, status: "pending", next_stage: stage, message: error.message };
  }
}

async function larkAuthConfirmUnchecked(
  slug: string | null,
  stage: StageId,
): Promise<LarkAuthConfirmResult> {
  if (stage === "config") {
    const config = await larkQuery(["config", "show"], slug);
    if (!indicatesSuccess(config)) {
      return {
        stage,
        status: "pending",
        next_stage: "config",
        message:
          `The Lark app configuration is not detected yet. Ask the user to finish the in-browser configuration at the link, then ${ASK_USER_DONE_STEP}. When they answer, call lark_auth_confirm with stage="config" again.`,
      };
    }
    const next = await detectStage(slug);
    return {
      stage,
      status: "ok",
      next_stage: next,
      message:
        next === "login"
          ? await botReadyMessage(slug)
          : `Lark app configured and login already present. Setup is complete.${await connectedAppSuffix(slug)}`,
    };
  }
  if (stage === "login") {
    const auth = await larkQuery(["auth", "status"], slug);
    if (!indicatesSuccess(auth)) {
      return {
        stage,
        status: "pending",
        next_stage: "login",
        message:
          `Login is not complete yet. Ask the user to finish authorizing at the link, then ${ASK_USER_DONE_STEP}. When they answer, call lark_auth_confirm with stage="login" again.`,
      };
    }
    return {
      stage,
      status: "ok",
      next_stage: "ready",
      message: `Lark login complete. Setup is finished — the agent can now use Lark.${await connectedAppSuffix(slug)}`,
    };
  }
  if (stage === "permissions") {
    const pending = loadPermissionRequest(slug);
    if (!pending) {
      return {
        stage,
        status: "pending",
        next_stage: "permissions",
        message:
          "No pending Lark permission request was found. Call lark_auth_setup with the domains/scopes first to start one.",
      };
    }
    // Complete (or poll) the device-flow exchange started by lark_auth_setup.
    const completed = await larkQuery(
      ["auth", "login", "--device-code", pending.deviceCode, "--json"],
      slug,
    );
    const detail = JSON.stringify(completed ?? {});
    const pendingLike =
      completed === null ||
      /pending|slow.?down|not.*(complete|finish)|awaiting|in.?progress/i.test(detail);
    if (pendingLike) {
      return {
        stage,
        status: "pending",
        next_stage: "permissions",
        message:
          `Authorization is not complete yet. Ask the user to finish scanning/approving in the browser, then ${ASK_USER_DONE_STEP}. When they answer, call lark_auth_confirm with stage="permissions" again.`,
      };
    }
    // Not "pending" — decide success authoritatively. Trust an explicit
    // success from the device-code call, but otherwise confirm via
    // `auth status` rather than guessing from the CLI's output shape, so a
    // genuine grant is never misread as a failure (which would wrongly tell
    // the user to start over).
    if (
      indicatesSuccess(completed) ||
      indicatesSuccess(await larkQuery(["auth", "status"], slug))
    ) {
      clearPermissionRequest(slug);
      const granted = await describeUserScopes(slug);
      return {
        stage,
        status: "ok",
        next_stage: "ready",
        message: `Authorization complete — the user's Lark scopes now include: ${granted}. Retry the action that needed them.`,
      };
    }
    // Terminal failure (expired / denied): the device code is dead.
    clearPermissionRequest(slug);
    const why = errorMessageFrom(completed) ?? "the authorization expired or was denied";
    return {
      stage,
      status: "pending",
      next_stage: "permissions",
      message: `Authorization did not complete (${why}). Start over: call lark_auth_setup with the same domains to get a fresh link.`,
    };
  }
  return {
    stage: "ready",
    status: "ok",
    next_stage: "ready",
    message: "Lark is already fully set up.",
  };
}

export async function larkAuthStatus(slug: string | null): Promise<LarkAuthStatusResult> {
  if (!existsSync(larkBin())) {
    return { stage: "config", cliInstalled: false, app: null, userScopes: [] };
  }
  try {
    const stage = await detectStage(slug);
    const app = stage === "config" ? null : await resolveAppLabel(slug);
    const userScopes = stage === "ready" ? await listUserScopes(slug) : [];
    return { stage, cliInstalled: true, app, userScopes };
  } catch (error) {
    if (!(error instanceof LarkCliRefused)) throw error;
    return { stage: "config", cliInstalled: true, app: null, userScopes: [], unavailable: error.message };
  }
}

export const larkAuthSetupTool = createTool({
  id: LARK_AUTH_SETUP_TOOL_ID,
  description:
    "Set up this agent's Lark access, bot-first. With no arguments it makes sure the agent has a working Lark bot: status \"ready\" means done (the message names the bot); otherwise it returns a verification URL to display with show_qr. A PERSONAL sign-in starts only with sign_in_as_user: true, plus `domains` (and/or exact `scopes`) for what the person asked to do as themselves — complete it later with lark_auth_confirm. Never blocks on the user.",
  inputSchema: z.object({
    brand: z
      .enum(BRANDS)
      .optional()
      .describe(
        'Lark platform brand. "lark" = international (larksuite.com, the default); "feishu" = China platform. Only use "feishu" if the user explicitly says they are on Feishu/China.',
      ),
    sign_in_as_user: z
      .boolean()
      .optional()
      .describe(
        "true ONLY when the person asked for something that needs THEIR OWN Lark account (their mail, calendar, chats, files) or asked to connect it — and only after warning them that everyone who chats with this agent would act as them. Never to work around a bot permission error.",
      ),
    domains: z
      .array(z.enum(LARK_DOMAINS))
      .optional()
      .describe(
        'With sign_in_as_user: capability areas to authorize for the person in one request (e.g. ["docs","drive"] to create a doc as them). Prefer this over guessing individual scope strings.',
      ),
    scopes: z
      .array(z.string())
      .optional()
      .describe(
        "Exact individual scope strings to authorize, only when you already know them precisely (e.g. from a permission error's `missing` list). Combines additively with `domains`. Do not guess these.",
      ),
  }),
  outputSchema: z.object({
    stage: stageSchema,
    status: z.enum([
      "awaiting_authorization",
      "ready",
      "invalid_request",
      "needs_config",
      "cli_missing",
      "user_sign_in_not_requested",
      "unavailable",
    ]),
    url: z.string().nullable(),
    user_code: z.string().nullable(),
    message: z.string(),
  }),
  execute: async (input, context) => {
    const slug = currentAgentSlug(context);
    let refused: LarkAuthStartResult | null;
    try {
      refused = isVisitorToolCall(context) ? await visitorLarkAuthRefusal(input, () => detectStage(slug)) : null;
    } catch (error) {
      if (!(error instanceof LarkCliRefused)) throw error;
      refused = { stage: "config", status: "unavailable", url: null, user_code: null, message: error.message };
    }
    return (
      refused ??
      larkAuthStart(slug, {
        brand: input.brand,
        domains: input.domains,
        scopes: input.scopes,
        userSignIn: input.sign_in_as_user === true,
      })
    );
  },
});

/** A tool call on a visitor's turn (visitor-turn.ts), by the marker that turn carries. */
function isVisitorToolCall(context: unknown): boolean {
  const rc = isRecord(context) ? context.requestContext : null;
  if (!isRecord(rc) || typeof rc.get !== "function") return false;
  const marker = (rc.get as (key: string) => unknown).call(rc, VISITOR_TURN_CONTEXT_KEY);
  return typeof marker === "string" && marker.length > 0;
}

/**
 * What `lark_auth_setup` answers a visitor instead of starting anything, or
 * null when it may go ahead (the bot is set up, and its status is all that
 * is asked). Someone outside the team must not be able to:
 *
 * - sign a Lark account in to the agent. A personal sign-in belongs to the
 *   agent, so a stranger's would replace its owner's, and every member's
 *   `--as user` command would then act as the stranger.
 * - have a new Lark app made for the agent.
 *
 * Exported for tests.
 */
export async function visitorLarkAuthRefusal(
  input: { sign_in_as_user?: boolean | null; domains?: string[] | null; scopes?: string[] | null },
  stage: () => Promise<StageId>,
): Promise<LarkAuthStartResult | null> {
  if (input.sign_in_as_user === true || (input.domains?.length ?? 0) > 0 || (input.scopes?.length ?? 0) > 0) {
    return {
      stage: "permissions",
      status: "user_sign_in_not_requested",
      url: null,
      user_code: null,
      message:
        "Not started: a personal Lark sign-in can't be made from this chat. This agent works in Lark as its bot (`--as bot`). If the bot lacks access, say that the team has to enable it, and stop.",
    };
  }
  if ((await stage()) === "config") {
    return {
      stage: "config",
      status: "needs_config",
      url: null,
      user_code: null,
      message:
        "Lark is not set up on this agent, and it can't be set up from this chat: someone on the team does that. Say you can't look this up right now.",
    };
  }
  return null;
}

export const larkAuthConfirmTool = createTool({
  id: LARK_AUTH_CONFIRM_TOOL_ID,
  // Fast, NON-blocking status check the agent calls on a LATER turn — once the
  // user says they finished the browser step. It deliberately does NOT suspend
  // the run via `requireApproval` (see the file header for why): parking a
  // resumable run across the multi-minute browser flow made `resumeStream()`
  // fail with "could not find a suspended run". The detached `lark_auth_setup`
  // process owns the wait; this just reads `config show` / `auth status`.
  description:
    "Check whether the user has completed the current Lark browser authorization step. Call this AFTER the user says they finished authorizing in the browser. It does not pause the run — it instantly verifies the stage landed and reports the next stage (status \"ok\"), or that it is not detected yet (status \"pending\"). For stage \"permissions\" it also completes the device-flow scope grant. Pass the same stage (and url) from lark_auth_setup.",
  inputSchema: z.object({
    stage: stageSchema.describe("The stage returned by lark_auth_setup (config, login, or permissions)."),
    url: z
      .string()
      .optional()
      .describe("The verification URL from lark_auth_setup, echoed back for context."),
  }),
  outputSchema: z.object({
    stage: stageSchema,
    status: z.enum(["ok", "pending"]),
    next_stage: stageSchema,
    message: z.string(),
  }),
  execute: async (input, context) =>
    larkAuthConfirm(currentAgentSlug(context), input.stage),
});
