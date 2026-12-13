// A coding agent's `claude` / `codex` command in a folder on the person's Mac
// (docs/mac-coding-folder.md): the fronts on the command PATH, and the relay
// they hand the command to, run against a stand-in for the Agent OS app.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { MAC_FOLDER_MARKER } from "./tools/mac-folder.js";

const SHIMS = resolve(fileURLToPath(import.meta.url), "../../shims");
// A plain script the image runs with `node`, not part of the typed sources.
const relayModule = (await import(pathToFileURL(join(SHIMS, "mac-folder-relay.mjs")).href)) as {
  MARKER: string;
  readMarker: (directory: string) => { url: string; grant: string; folder: string } | null;
  readTask: (stream: NodeJS.ReadableStream, options?: { idleMs?: number; max?: number }) => Promise<Buffer>;
  relay: (input: {
    tool: string;
    args: string[];
    task: Buffer;
    ask: (body: Record<string, unknown>, timeoutMs: number) => Promise<{ status: number; body: Record<string, unknown> | null }>;
    stdout: NodeJS.WritableStream;
    stderr: NodeJS.WritableStream;
    sleep: (ms: number) => Promise<void>;
    stopped: () => boolean;
    claudeApiKey?: string | null;
  }) => Promise<number | null>;
};
const { relay, readMarker, readTask } = relayModule;

const root = mkdtempSync(join(tmpdir(), "agent-os-mac-folder-"));
after(() => rmSync(root, { recursive: true, force: true }));

function collect() {
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  stream.on("data", (chunk: Buffer) => chunks.push(chunk));
  return { stream, text: () => Buffer.concat(chunks).toString("utf8") };
}

type Ask = Parameters<typeof relay>[0]["ask"];
async function run(ask: Ask, options: { stopped?: () => boolean; task?: string; tool?: string; claudeApiKey?: string } = {}) {
  const out = collect();
  const err = collect();
  const code = await relay({
    claudeApiKey: options.claudeApiKey ?? null,
    tool: options.tool ?? "claude",
    args: ["-p", "--output-format", "json"],
    task: Buffer.from(options.task ?? "fix the tests"),
    ask,
    stdout: out.stream,
    stderr: err.stream,
    sleep: async () => {},
    stopped: options.stopped ?? (() => false),
  });
  return { code, out: out.text(), err: err.text() };
}
const b64 = (text: string) => Buffer.from(text).toString("base64");

test("API key on: a Claude Code run on the Mac is started with the message's relay key, a Codex run never", async () => {
  const asked: Record<string, unknown>[] = [];
  const ask: Ask = async (body) => {
    asked.push(body);
    if (body.action === "start") return { status: 200, body: { ok: true, id: "run-1", key: "key-1" } };
    return { status: 200, body: { ok: true, out: "", err: "", offset: 0, errOffset: 0, done: true, exitCode: 0 } };
  };
  await run(ask, { claudeApiKey: "agentos-claude.cody.1999999999.sig" });
  assert.equal(asked[0]?.claudeApiKey, "agentos-claude.cody.1999999999.sig");
  asked.length = 0;
  await run(ask, { claudeApiKey: "agentos-claude.ada.1999999999.sig", tool: "codex" });
  assert.equal("claudeApiKey" in (asked[0] ?? {}), false);
  asked.length = 0;
  await run(ask);
  assert.equal("claudeApiKey" in (asked[0] ?? {}), false);
});

test("the tool and the relay name the same marker file", () => {
  assert.equal(relayModule.MARKER, MAC_FOLDER_MARKER);
});

test("a run on the Mac is started with the command line and the task, and copied out to its end", async () => {
  const asked: Record<string, unknown>[] = [];
  const reads = [
    { ok: true, out: b64('{"type":"system"}\n'), err: "", offset: 18, errOffset: 0, done: false },
    { ok: true, out: "", err: b64("warning\n"), offset: 18, errOffset: 8, done: false },
    { ok: true, out: b64('{"type":"result"}\n'), err: "", offset: 36, errOffset: 8, done: true, exitCode: 3 },
  ];
  const result = await run(async (body) => {
    asked.push(body);
    if (body.action === "start") return { status: 200, body: { ok: true, id: "run-1", key: "key-1" } };
    return { status: 200, body: reads.shift()! };
  });
  assert.deepEqual(asked[0], { action: "start", tool: "claude", args: ["-p", "--output-format", "json"], stdin: b64("fix the tests") });
  // Each read asks from where the last one ended, with the key the start gave.
  assert.deepEqual(asked.slice(1).map(({ id, key, offset, errOffset }) => [id, key, offset, errOffset]), [
    ["run-1", "key-1", 0, 0], ["run-1", "key-1", 18, 0], ["run-1", "key-1", 18, 8],
  ]);
  assert.equal(result.out, '{"type":"system"}\n{"type":"result"}\n');
  assert.equal(result.err, "warning\n");
  // The command ends as the run on the Mac ended.
  assert.equal(result.code, 3);
});

test("a refusal is said in the command's own name, for the agent to act on", async () => {
  const refused = await run(async () => ({
    status: 200,
    body: { ok: false, code: "not_approved", message: "This folder is not on this agent's list on this Mac any more." },
  }));
  assert.equal(refused.code, 1);
  assert.equal(refused.err, "claude: This folder is not on this agent's list on this Mac any more.\n");
  assert.equal(refused.out, "");

  // The app was restarted since the pass was made.
  const stale = await run(async () => ({ status: 401, body: { error: "unauthorized" } }));
  assert.equal(stale.code, 1);
  assert.match(stale.err, /^claude: this folder's pass is no longer accepted .* Call mac_folder_open again/);

  const down = await run(async () => { throw new Error("connect ECONNREFUSED"); });
  assert.equal(down.code, 1);
  assert.match(down.err, /could not reach the Agent OS app .* ECONNREFUSED/);
});

test("a read that fails is tried again, and a run the Mac no longer knows ends the command", async () => {
  let reads = 0;
  const flaky = await run(async (body) => {
    if (body.action === "start") return { status: 200, body: { ok: true, id: "run-1", key: "key-1" } };
    reads += 1;
    if (reads < 3) throw new Error("timeout");
    return { status: 200, body: { ok: true, out: b64("done\n"), err: "", offset: 5, errOffset: 0, done: true, exitCode: 0 } };
  });
  assert.deepEqual([flaky.code, flaky.out], [0, "done\n"]);

  const gone = await run(async (body) => body.action === "start"
    ? { status: 200, body: { ok: true, id: "run-1", key: "key-1" } }
    : { status: 200, body: { ok: false, code: "unknown_run", message: "That run is not known on this Mac any more." } });
  assert.equal(gone.code, 1);
  assert.match(gone.err, /the run on the Mac is gone/);

  const silent = await run(async (body) => {
    if (body.action === "start") return { status: 200, body: { ok: true, id: "run-1", key: "key-1" } };
    throw new Error("timeout");
  });
  assert.equal(silent.code, 1);
  assert.match(silent.err, /lost the run on the Mac/);
});

test("told to stop, the relay stops the run on the Mac before it ends", async () => {
  const asked: unknown[] = [];
  let stop = false;
  const result = await run(async (body) => {
    asked.push(body.action);
    if (body.action === "start") return { status: 200, body: { ok: true, id: "run-1", key: "key-1" } };
    if (body.action === "read") {
      stop = true;
      return { status: 200, body: { ok: true, out: b64("half"), err: "", offset: 4, errOffset: 0, done: false } };
    }
    return { status: 200, body: { ok: true } };
  }, { stopped: () => stop });
  assert.deepEqual(asked, ["start", "read", "stop"]);
  // Null: the caller exits with the signal's own code.
  assert.equal(result.code, null);
});

test("the task is standard input to its end, or nothing when none comes", async () => {
  const piped = new PassThrough();
  const reading = readTask(piped, { idleMs: 20 });
  piped.write("first ");
  // Slower than the idle wait: once a task has started, its end is waited for.
  await new Promise((done) => setTimeout(done, 60));
  piped.end("second");
  assert.equal((await reading).toString(), "first second");

  // A pipe nobody writes to or closes: the command does not hang on it.
  assert.equal((await readTask(new PassThrough(), { idleMs: 20 })).length, 0);
  assert.equal((await readTask(Object.assign(new PassThrough(), { isTTY: true }), { idleMs: 20 })).length, 0);

  const large = new PassThrough();
  const refused = assert.rejects(readTask(large, { idleMs: 20, max: 4 }), /larger than 4 MB/);
  large.end("12345");
  await refused;
});

test("a directory is a Mac folder only with a whole marker of ours in it", () => {
  const directory = join(root, "markers");
  mkdirSync(directory);
  assert.equal(readMarker(directory), null);
  writeFileSync(join(directory, MAC_FOLDER_MARKER), "not json");
  assert.equal(readMarker(directory), null);
  writeFileSync(join(directory, MAC_FOLDER_MARKER), JSON.stringify({ folder: "/Users/me/site", grant: "v1.a.b" }));
  assert.equal(readMarker(directory), null);
  writeFileSync(join(directory, MAC_FOLDER_MARKER), JSON.stringify({ folder: "/Users/me/site", grant: "v1.a.b", url: "http://127.0.0.1:1/run" }));
  assert.deepEqual(readMarker(directory), { folder: "/Users/me/site", grant: "v1.a.b", url: "http://127.0.0.1:1/run" });
});

// The fronts themselves, as a command would meet them: first on PATH, with the
// agent computer's own CLI behind them.
const volume = join(root, "volume");
mkdirSync(join(volume, "bin"), { recursive: true });
mkdirSync(join(volume, "opt/claude-code/node_modules/.bin"), { recursive: true });
for (const [file, name] of [[join(volume, "bin/codex"), "codex"], [join(volume, "opt/claude-code/node_modules/.bin/claude"), "claude"]]) {
  writeFileSync(file!, `#!/bin/sh\necho "here ${name}: $*"\n`);
  chmodSync(file!, 0o755);
}

function command(tool: "claude" | "codex", args: string[], cwd: string, input = "") {
  return new Promise<{ status: number | null; out: string; err: string }>((done) => {
    const child = spawn("sh", [join(SHIMS, tool), ...args], {
      cwd,
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", MASTRA_ROOT: volume, AGENT_OS_SHIM_LIB: SHIMS },
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk: Buffer) => { out += chunk; });
    child.stderr.on("data", (chunk: Buffer) => { err += chunk; });
    child.on("close", (status) => done({ status, out, err }));
    child.stdin.end(input);
  });
}

async function json(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
}

test("outside a Mac folder both commands run the agent computer's own CLI, unchanged", async () => {
  const elsewhere = join(root, "elsewhere");
  mkdirSync(elsewhere);
  assert.equal((await command("claude", ["-p", "--model", "opus"], elsewhere)).out, "here claude: -p --model opus\n");
  assert.equal((await command("codex", ["exec", "--json", "a b"], elsewhere)).out, "here codex: exec --json a b\n");
});

test("in a Mac folder both commands run on the Mac: the pass, the command line and the task go to the app", async () => {
  const seen: { authorization: string | undefined; body: Record<string, unknown> }[] = [];
  const server = createServer(async (request, response) => {
    const body = await json(request);
    seen.push({ authorization: request.headers.authorization, body });
    const answer = body.action === "start"
      ? { ok: true, id: "run-1", key: "key-1" }
      : { ok: true, out: b64(`on the Mac: ${String(seen[seen.length - 2]?.body.tool)}\n`), err: "", offset: 1, errOffset: 0, done: true, exitCode: 7 };
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(answer));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/runtime/mac-folder/run`;
  const standIn = join(root, "stand-in");
  mkdirSync(standIn);
  writeFileSync(join(standIn, MAC_FOLDER_MARKER), JSON.stringify({ folder: "/Users/me/site", grant: "v1.pass.signature", url }));

  const claude = await command("claude", ["-p", "--dangerously-skip-permissions", "--output-format", "json"], standIn, "fix the tests");
  assert.deepEqual([claude.status, claude.out, claude.err], [7, "on the Mac: claude\n", ""]);
  const codex = await command("codex", ["exec", "--json", "say hi"], standIn);
  assert.deepEqual([codex.status, codex.out, codex.err], [7, "on the Mac: codex\n", ""]);

  const starts = seen.filter(({ body }) => body.action === "start");
  assert.deepEqual(starts.map(({ body }) => body), [
    // The flags go as typed: the Mac rewrites them, not this side.
    { action: "start", tool: "claude", args: ["-p", "--dangerously-skip-permissions", "--output-format", "json"], stdin: b64("fix the tests") },
    { action: "start", tool: "codex", args: ["exec", "--json", "say hi"], stdin: "" },
  ]);
  assert.ok(seen.every(({ authorization }) => authorization === "Bearer v1.pass.signature"));
});

test("stopping the command stops the run on the Mac at once, not at the end of a long read", async () => {
  const actions: unknown[] = [];
  let stopAsked!: () => void;
  const stopSeen = new Promise<void>((done) => { stopAsked = done; });
  const server = createServer(async (request, response) => {
    const body = await json(request);
    actions.push(body.action);
    const send = (answer: unknown) => response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(answer));
    if (body.action === "start") return send({ ok: true, id: "run-1", key: "key-1" });
    if (body.action === "stop") {
      stopAsked();
      return send({ ok: true });
    }
    // A read with nothing new: the app holds it open, as it does for 15 seconds.
    response.on("close", () => {});
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  after(() => { server.closeAllConnections(); server.close(); });
  const standIn = join(root, "stand-in-stop");
  mkdirSync(standIn);
  writeFileSync(join(standIn, MAC_FOLDER_MARKER), JSON.stringify({
    folder: "/Users/me/site", grant: "v1.pass.signature",
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/run`,
  }));
  const child = spawn("sh", [join(SHIMS, "claude"), "-p"], {
    cwd: standIn,
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", MASTRA_ROOT: volume, AGENT_OS_SHIM_LIB: SHIMS },
    stdio: ["ignore", "ignore", "ignore"],
  });
  const exited = new Promise<number | null>((done) => child.on("close", (status) => done(status)));
  // Once the read is waiting, the command is told to stop.
  while (!actions.includes("read")) await new Promise((done) => setTimeout(done, 20));
  const started = Date.now();
  child.kill("SIGTERM");
  await stopSeen;
  assert.equal(await exited, 143);
  assert.ok(Date.now() - started < 5000, "the stop did not wait for the read");
  assert.deepEqual(actions, ["start", "read", "stop"]);
});
