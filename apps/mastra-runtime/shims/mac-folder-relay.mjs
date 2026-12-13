#!/usr/bin/env node
// The far end of `claude` / `codex` when a coding agent works in a folder on
// the person's Mac (the Agent OS app on a Mac; docs/mac-coding-folder.md).
//
// The agent's command runs here, in the Linux agent computer, from a stand-in
// directory the `mac_folder_open` tool made (src/tools/mac-folder.ts). The
// project itself is on the Mac, with the Mac's builds of its tools, so the
// coding CLI has to run there. This script hands the command line and the task
// on standard input to the Agent OS app, which starts the Mac's own Claude
// Code or Codex in the folder the person chose, and then copies what that run
// writes to this process's standard output and error until it ends. To
// everything that started the command (the agent, a background run, the live
// steps in chat) it is the same process it always was.
//
// It holds no secret of the agent computer. What lets it ask is the signed
// pass in the stand-in directory's marker file, which names the agent and the
// folder; the app decides everything else (which folder, which flags).
//
// A message sent with API key on in the model picker gives its commands a
// relay key for the agent computer's Anthropic key (src/claude-api-turn.ts).
// This hands that stand-in, never the key itself, to the app with a Claude
// Code run, and the app points the Mac's Claude Code at the agent computer's
// relay with it (CodingPolicy.swift `withClaudeApiKey`).
//
// usage: mac-folder-relay.mjs <claude|codex> [arguments…]
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const MARKER = ".agent-os-mac-folder.json";
/** A task file is a page or two. The app refuses more than 6 MB of base64. */
const MAX_STDIN = 4 * 1024 * 1024;
/** With no task on standard input and nobody closing it, go on without one, as Claude Code does. */
const STDIN_IDLE_MS = 3000;
const READ_WAIT_MS = 15_000;
/** This many reads in a row with no answer, and the run is given up on. */
const MAX_FAILURES = 8;

export function readMarker(directory) {
  try {
    const marker = JSON.parse(readFileSync(join(directory, MARKER), "utf8"));
    if (typeof marker?.url === "string" && typeof marker.grant === "string" && typeof marker.folder === "string") {
      return marker;
    }
  } catch {
    // No marker, or not ours.
  }
  return null;
}

/** Standard input to its end, or nothing when none comes. */
export function readTask(stream, { idleMs = STDIN_IDLE_MS, max = MAX_STDIN } = {}) {
  if (stream.isTTY) return Promise.resolve(Buffer.alloc(0));
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const finish = () => {
      clearTimeout(idle);
      stream.removeAllListeners("data").removeAllListeners("end").removeAllListeners("error");
      stream.pause();
      resolve(Buffer.concat(chunks));
    };
    const idle = setTimeout(() => {
      if (size === 0) finish();
    }, idleMs);
    stream.on("data", (chunk) => {
      size += chunk.length;
      if (size > max) {
        clearTimeout(idle);
        reject(new Error("the task on standard input is larger than 4 MB"));
        return;
      }
      chunks.push(chunk);
    });
    stream.on("end", finish);
    stream.on("error", finish);
  });
}

function write(stream, data) {
  if (data.length === 0) return Promise.resolve();
  return new Promise((resolve) => stream.write(data, () => resolve()));
}

/**
 * Runs the tool on the Mac and resolves with the exit code for this process,
 * or null when it was told to stop. `ask(body, timeoutMs)` posts to the app
 * and returns `{ status, body }`; a read it is waiting on is given up when
 * this process is told to stop.
 */
export async function relay({ tool, args, task, ask, stdout, stderr, sleep, stopped, claudeApiKey = null }) {
  const say = (message) => write(stderr, Buffer.from(`${tool}: ${message}\n`));
  let started;
  try {
    const start = { action: "start", tool, args, stdin: task.toString("base64") };
    if (tool === "claude" && claudeApiKey) start.claudeApiKey = claudeApiKey;
    started = await ask(start, 60_000);
  } catch (error) {
    await say(`could not reach the Agent OS app to start the run on the Mac: ${error?.message ?? error}`);
    return 1;
  }
  if (started.status === 401) {
    await say("this folder's pass is no longer accepted (Agent OS on the Mac was restarted). Call mac_folder_open again for this folder, then run the command again.");
    return 1;
  }
  if (started.status !== 200 || started.body?.ok !== true) {
    await say(started.body?.message ?? started.body?.error ?? `the run could not be started on the Mac (HTTP ${started.status})`);
    return 1;
  }
  const { id, key } = started.body;
  let offset = 0;
  let errOffset = 0;
  let failures = 0;
  for (;;) {
    if (stopped()) {
      await ask({ action: "stop", id, key }, 10_000).catch(() => {});
      return null;
    }
    let answer;
    try {
      answer = await ask({ action: "read", id, key, offset, errOffset, waitMs: READ_WAIT_MS }, READ_WAIT_MS + 30_000);
    } catch {
      answer = null;
    }
    if (stopped()) continue;
    const read = answer?.status === 200 ? answer.body : null;
    if (read?.ok === true) {
      failures = 0;
      await write(stdout, Buffer.from(read.out ?? "", "base64"));
      await write(stderr, Buffer.from(read.err ?? "", "base64"));
      offset = read.offset;
      errOffset = read.errOffset;
      if (read.done) return typeof read.exitCode === "number" ? read.exitCode : 1;
      continue;
    }
    if (read?.code === "unknown_run" || answer?.status === 401) {
      await say("the run on the Mac is gone (Agent OS on the Mac was restarted). Call mac_folder_open again, then check the folder's state before running anything again.");
      return 1;
    }
    failures += 1;
    if (failures >= MAX_FAILURES) {
      await say("lost the run on the Mac: the Agent OS app stopped answering. The run is stopped there when nobody reads it for two minutes.");
      return 1;
    }
    await sleep(Math.min(1000 * failures, 5000));
  }
}

async function main() {
  const [tool, ...args] = process.argv.slice(2);
  const marker = readMarker(process.cwd());
  if (!marker || (tool !== "claude" && tool !== "codex")) {
    process.stderr.write(`${tool ?? "mac-folder-relay"}: this directory is not a folder on the Mac. Call mac_folder_open first and run the command from the directory it gives.\n`);
    return 1;
  }
  // API key on for this message (src/claude-api-turn.ts): the run on the Mac
  // uses the agent computer's key too. On without a relay key runs nothing,
  // as the `claude` front does in the agent computer.
  const apiKeyOn = process.env.AGENT_OS_CLAUDE_AUTH === "api-key";
  const claudeApiKey = apiKeyOn ? process.env.AGENT_OS_CLAUDE_KEY?.trim() || null : null;
  if (tool === "claude" && apiKeyOn && !claudeApiKey) {
    process.stderr.write("claude: API key is turned on, but this command was not given the agent computer's key. Only a command started for a message sent with API key on in the model picker gets it: ask the user to send the message again with API key on.\n");
    return 1;
  }
  let task;
  try {
    task = await readTask(process.stdin);
  } catch (error) {
    process.stderr.write(`${tool}: ${error.message}\n`);
    return 1;
  }
  const signals = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };
  let stoppedBy = null;
  // Told to stop: give up the read in flight, so the run on the Mac is stopped now.
  const waiting = new AbortController();
  const stop = (signal) => {
    stoppedBy ??= signal;
    waiting.abort();
  };
  for (const signal of Object.keys(signals)) process.on(signal, () => stop(signal));
  // Whoever reads this process went away: nothing left to copy the run to.
  process.stdout.on("error", () => stop("SIGTERM"));
  process.stderr.on("error", () => {});
  const ask = async (body, timeoutMs) => {
    const limits = [AbortSignal.timeout(timeoutMs)];
    if (body.action === "read") limits.push(waiting.signal);
    const response = await fetch(marker.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${marker.grant}` },
      body: JSON.stringify(body),
      signal: AbortSignal.any(limits),
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  const code = await relay({
    tool,
    args,
    task,
    ask,
    stdout: process.stdout,
    stderr: process.stderr,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    stopped: () => stoppedBy !== null,
    claudeApiKey,
  });
  return code ?? signals[stoppedBy] ?? 1;
}

// Imported by its test; run by the `claude` and `codex` fronts.
function isMain() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}
if (isMain()) {
  main().then((code) => process.exit(code), (error) => {
    process.stderr.write(`mac-folder-relay: ${error?.stack ?? error}\n`);
    process.exit(1);
  });
}
