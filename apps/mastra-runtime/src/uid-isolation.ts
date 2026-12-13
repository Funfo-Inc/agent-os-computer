/**
 * Per-agent OS-uid isolation for shell commands (`MASTRA_SANDBOX_ISOLATION=uid`).
 *
 * Threat addressed: with `isolation: none` every agent's `execute_command`
 * runs as the same uid on a shared volume, so a prompt-injected command in
 * agent A can read agent B's workspace files. This module drops each shell
 * command to a per-agent OS uid so the kernel — not a prompt convention —
 * enforces the boundary between agents' `agents/<slug>/` trees.
 *
 * Mechanism (route (a) in docs/runtime-sandbox-security.md): in this mode the
 * runtime server itself runs as **root** (see the Dockerfile entrypoint). Two
 * facts make the whole thing hang together:
 *
 *   1. Shell commands run as a per-agent uid. We do NOT call setuid() ourselves
 *      — we exec `setpriv --reuid <uid> --regid <uid> --clear-groups`, a
 *      hardened util-linux tool that performs the drop correctly and REFUSES to
 *      exec the target if any step of the drop fails (no "command silently ran
 *      as root" footgun).
 *   2. The in-process filesystem tools (read_file/write_file/…) still run in the
 *      root server. For them to share files with the uid-dropped commands, the
 *      agent tree is kept owned by the agent uid: root can read/write it
 *      regardless, and before each command we re-chown any entry the filesystem
 *      tools created as root back to the agent uid. The agent-root dir is 0700,
 *      so another agent's uid cannot traverse in.
 *
 * uid allocation is a persistent, append-only slug→uid table on the volume so an
 * agent keeps the same uid (and thus its files stay accessible) across restarts.
 */
import {
  chmodSync,
  chownSync,
  lchownSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { spawn } from "node:child_process";
import { isAbsolute, join, resolve, sep } from "node:path";

import type {
  CommandResult,
  ExecuteCommandOptions,
} from "@mastra/core/workspace";

import { startFolderProblem } from "./command-start-folder.js";

// Per-agent uids live in a high, unprivileged range that can't collide with the
// server's own uid, the `agentos` user (1001), or system accounts.
const UID_BASE = 20_000;
const UID_RANGE = 10_000; // 20000..29999
const SETPRIV_BIN = "/usr/bin/setpriv";

/** Path of the root-owned slug→uid allocation table on the volume. */
function uidMapPath(root: string): string {
  return join(root, ".funfo", "uid-map.tsv");
}

// In-memory mirror of the allocation table, loaded once. `null` until loaded.
let uidMap: Map<string, number> | null = null;

function loadUidMap(root: string): Map<string, number> {
  if (uidMap) return uidMap;
  const map = new Map<string, number>();
  let raw = "";
  try {
    raw = readFileSync(uidMapPath(root), "utf8");
  } catch {
    // Missing table on first boot — start empty.
  }
  for (const line of raw.split("\n")) {
    if (!line) continue;
    const [slug, uidStr] = line.split("\t");
    const uid = Number(uidStr);
    if (slug && Number.isInteger(uid)) map.set(slug, uid);
  }
  uidMap = map;
  return map;
}

/**
 * Resolve (allocating on first use) the OS uid for an agent slug. Runs entirely
 * synchronously so the check-allocate-persist sequence is atomic under Node's
 * single thread — two concurrent commands for a new slug can't race to two uids.
 *
 * Allocation is sequential within the range; on exhaustion (far more agents than
 * any real tenant has) we fall back to a deterministic hash so isolation
 * degrades to "possible collision between two specific agents" rather than
 * failing the command outright.
 */
export function resolveAgentUid(root: string, slug: string): number {
  const map = loadUidMap(root);
  const existing = map.get(slug);
  if (existing !== undefined) return existing;

  let uid = UID_BASE + map.size;
  if (uid >= UID_BASE + UID_RANGE) {
    let h = 0;
    for (let i = 0; i < slug.length; i += 1) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
    uid = UID_BASE + (h % UID_RANGE);
    console.warn(
      `[uid-isolation] uid range exhausted; hash-mapped ${slug} -> ${uid} (collision possible)`,
    );
  }
  map.set(slug, uid);
  persistUidMap(root, map);
  return uid;
}

function persistUidMap(root: string, map: Map<string, number>): void {
  const dir = join(root, ".funfo");
  mkdirSync(dir, { recursive: true });
  const body = Array.from(map.entries())
    .map(([slug, uid]) => `${slug}\t${uid}`)
    .join("\n");
  // Write-and-rename so a crash mid-write can't corrupt the table.
  const tmp = `${uidMapPath(root)}.tmp`;
  writeFileSync(tmp, `${body}\n`, "utf8");
  renameSync(tmp, uidMapPath(root));
  try {
    chmodSync(uidMapPath(root), 0o600);
  } catch {
    // Best-effort; the file is root-owned regardless.
  }
}

/**
 * Make the agent tree owned by its uid and private (0700), and re-chown any
 * entry the root-run filesystem tools created since the last command. Cheap in
 * steady state: entries already owned by the uid are skipped, so only newly
 * root-owned files are touched. Called immediately before every command so the
 * uid-dropped shell always sees a tree it fully owns.
 */
export function ensureAgentOwnership(agentRoot: string, uid: number, gid: number): void {
  mkdirSync(agentRoot, { recursive: true });
  chownTreeToUid(agentRoot, uid, gid);
  try {
    chmodSync(agentRoot, 0o700);
  } catch {
    // Non-fatal: ownership already gates access; the mode is defense in depth.
  }
}

function chownTreeToUid(dir: string, uid: number, gid: number, depth = 0): void {
  if (depth > 64) return; // guard against pathological nesting / symlink games
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  // The dir itself.
  try {
    const st = lstatSync(dir);
    if (st.uid !== uid || st.gid !== gid) chownSync(dir, uid, gid);
  } catch {
    // ignore
  }
  for (const name of entries) {
    const full = join(dir, name);
    let st;
    try {
      st = lstatSync(full);
    } catch {
      continue;
    }
    if (st.isSymbolicLink()) {
      // Never follow symlinks; fix the link's own ownership only.
      try {
        if (st.uid !== uid || st.gid !== gid) lchownSync(full, uid, gid);
      } catch {
        /* ignore */
      }
      continue;
    }
    try {
      if (st.uid !== uid || st.gid !== gid) chownSync(full, uid, gid);
    } catch {
      /* ignore */
    }
    if (st.isDirectory()) chownTreeToUid(full, uid, gid, depth + 1);
  }
}

/**
 * Resolve a command's working directory the same way Mastra's LocalProcessManager
 * does: an absolute cwd is used verbatim; a relative cwd is resolved under the
 * agent root (and contained there). Ownership (0700) enforces the real boundary,
 * so an absolute path that escapes the tree simply hits another uid's private
 * dir and is denied.
 */
function resolveCwd(optCwd: string | undefined, workingDir: string): string {
  if (!optCwd) return workingDir;
  if (isAbsolute(optCwd)) return optCwd;
  const nwd = resolve(workingDir);
  const noc = resolve(nwd, optCwd);
  const under = noc === nwd || noc.startsWith(nwd + sep);
  return under ? noc : resolve(workingDir, optCwd);
}

/** POSIX single-quote a shell arg — matches Mastra's `shellQuote` for parity. */
function shellQuote(arg: string): string {
  if (arg === "") return "''";
  if (/^[A-Za-z0-9_./:@%+=-]+$/.test(arg)) return arg;
  return `'${arg.replace(/'/g, "'\\''")}'`;
}

type UidExecuteCommand = (
  command: string,
  args?: string[],
  opts?: ExecuteCommandOptions,
) => Promise<CommandResult>;

/**
 * Build a drop-in replacement for `LocalSandbox.executeCommand` that runs the
 * command as the agent's uid. Reproduces the semantics the base implementation
 * relies on — `sh -c "<fullCommand>"`, controlled env, contained cwd, streaming
 * via onStdout/onStderr, timeout + abort via process-group kill — but wraps the
 * exec in `setpriv` so the child drops privilege before it runs.
 */
export function makeUidExecuteCommand(input: {
  root: string;
  slug: string;
  agentRoot: string;
  baseEnv: NodeJS.ProcessEnv;
}): UidExecuteCommand {
  const { root, slug, agentRoot, baseEnv } = input;
  return (command, args, opts) => {
    const fullCommand =
      args && args.length > 0
        ? `${command} ${args.map(shellQuote).join(" ")}`
        : command;
    const uid = resolveAgentUid(root, slug);
    const gid = uid; // per-agent primary group == uid; no shared group across agents
    ensureAgentOwnership(agentRoot, uid, gid);

    const cwd = resolveCwd(opts?.cwd, agentRoot);
    // A working folder the command cannot start in fails here with a message
    // that says so (command-start-folder.ts), as a launch failure below does:
    // exit 126 and the reason on stderr. Checked as root, which is also who
    // enters the folder when setpriv starts.
    const problem = startFolderProblem(cwd, agentRoot);
    if (problem) {
      return Promise.resolve({
        success: false,
        exitCode: 126,
        stdout: "",
        stderr: problem,
        executionTimeMs: 0,
        timedOut: false,
        killed: false,
        command: fullCommand,
        args,
      });
    }
    // HOME points at the owned tree so tools that write dotfiles (git, gh, npm)
    // land them where the agent uid can write, not the root server's home.
    const env: NodeJS.ProcessEnv = { ...baseEnv, ...(opts?.env ?? {}), HOME: agentRoot };

    const argv = [
      "--reuid",
      String(uid),
      "--regid",
      String(gid),
      "--clear-groups",
      "--",
      "/bin/sh",
      "-c",
      fullCommand,
    ];
    return runDroppedCommand({
      argv,
      cwd,
      env,
      fullCommand,
      args,
      timeout: opts?.timeout,
      onStdout: opts?.onStdout,
      onStderr: opts?.onStderr,
      abortSignal: opts?.abortSignal,
    });
  };
}

function runDroppedCommand(input: {
  argv: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  fullCommand: string;
  args?: string[];
  timeout?: number;
  onStdout?: (data: string) => void;
  onStderr?: (data: string) => void;
  abortSignal?: AbortSignal;
}): Promise<CommandResult> {
  const { argv, cwd, env, fullCommand, args, timeout, onStdout, onStderr, abortSignal } = input;
  const startedAt = Date.now();
  return new Promise<CommandResult>((resolvePromise) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;

    // detached: own process group so a timeout/abort can SIGKILL the whole tree
    // (the command may spawn children), not just the top `sh`.
    const child = spawn(SETPRIV_BIN, argv, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });

    const killGroup = (signal: NodeJS.Signals) => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, signal);
      } catch {
        try {
          child.kill(signal);
        } catch {
          /* already gone */
        }
      }
    };

    const timer =
      timeout && timeout > 0
        ? setTimeout(() => {
            timedOut = true;
            killGroup("SIGKILL");
          }, timeout)
        : null;

    const onAbort = () => killGroup("SIGKILL");
    if (abortSignal) {
      if (abortSignal.aborted) onAbort();
      else abortSignal.addEventListener("abort", onAbort, { once: true });
    }

    child.stdout?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      stdout += text;
      onStdout?.(text);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      stderr += text;
      onStderr?.(text);
    });

    const finish = (exitCode: number, killed: boolean) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      abortSignal?.removeEventListener("abort", onAbort);
      resolvePromise({
        success: exitCode === 0 && !timedOut,
        exitCode,
        stdout,
        stderr,
        executionTimeMs: Date.now() - startedAt,
        timedOut,
        killed,
        command: fullCommand,
        args,
      });
    };

    child.on("error", (err) => {
      // Couldn't launch setpriv at all (missing binary, etc.). Surface as a
      // failed command rather than crashing the server.
      stderr += `${stderr ? "\n" : ""}[uid-isolation] failed to launch: ${
        err instanceof Error ? err.message : String(err)
      }`;
      finish(126, false);
    });

    child.on("close", (code, signal) => {
      if (signal) {
        // 128 + signal number is the conventional shell exit for a signal;
        // approximate SIGKILL(9) when we can't map the name.
        finish(timedOut ? 137 : 128 + signalNumber(signal), true);
      } else {
        finish(code ?? 1, false);
      }
    });
  });
}

function signalNumber(signal: NodeJS.Signals): number {
  const known: Record<string, number> = { SIGKILL: 9, SIGTERM: 15, SIGINT: 2, SIGHUP: 1 };
  return known[signal] ?? 9;
}

/** True if the agent-root path exists and is already owned by the given uid. */
export function agentRootOwnedBy(agentRoot: string, uid: number): boolean {
  try {
    return statSync(agentRoot).uid === uid;
  } catch {
    return false;
  }
}
