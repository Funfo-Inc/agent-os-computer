import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { CliSignInError } from "./cli-signin.js";
import {
  CLAUDE_CODE_LIST_ARGS,
  ClaudeCodeCommandsError,
  INITIALIZE_REQUEST,
  listClaudeCodeCommands,
  readInitializeAnswer,
  setClaudeCodeListSpawnerForTests,
  type ListSpawner,
} from "./claude-code-commands.js";
import { agentClaudeHome, type RuntimeEnv } from "./config.js";

let root: string;
let env: RuntimeEnv;

type Spawned = {
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  written: string[];
  ended: boolean;
  killed: boolean;
  /** End the process the way a crash would. */
  exit: (code: number | null) => void;
};

let spawned: Spawned[];
/** What the fake Claude Code prints once it reads the initialize request. */
let reply: (request: string) => string[];

const fakeSpawner: ListSpawner = (run) => {
  let resolve: (code: number | null) => void = () => undefined;
  const done = new Promise<number | null>((r) => {
    resolve = r;
  });
  let listener: (chunk: string) => void = () => undefined;
  const record: Spawned = { ...run, written: [], ended: false, killed: false, exit: (code) => resolve(code) };
  spawned.push(record);
  return {
    onStdout: (next) => {
      listener = next;
    },
    write: (text) => {
      record.written.push(text);
      for (const chunk of reply(text)) listener(chunk);
    },
    end: () => {
      record.ended = true;
      resolve(0);
    },
    kill: () => {
      record.killed = true;
      resolve(null);
    },
    done,
  };
};

function installClaude(): string {
  const binary = join(root, "opt", "claude-code", "node_modules", ".bin", "claude");
  mkdirSync(dirname(binary), { recursive: true });
  writeFileSync(binary, "");
  return binary;
}

function answer(commands: unknown[], requestId = "agent-os-list-commands"): string {
  return `${JSON.stringify({
    type: "control_response",
    response: { subtype: "success", request_id: requestId, response: { commands, models: [], account: {} } },
  })}\n`;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "claude-code-commands-"));
  mkdirSync(join(root, "agents", "cody"), { recursive: true });
  env = { root, sandboxIsolation: "none" } as RuntimeEnv;
  spawned = [];
  reply = () => [];
  setClaudeCodeListSpawnerForTests(fakeSpawner);
});

afterEach(() => {
  setClaudeCodeListSpawnerForTests(null);
  rmSync(root, { recursive: true, force: true });
});

test("says not installed, and starts nothing, when Claude Code is not on the computer", async () => {
  assert.deepEqual(await listClaudeCodeCommands(env, "cody"), { installed: false, commands: [] });
  assert.equal(spawned.length, 0);
});

test("refuses an agent that is not on this computer", async () => {
  installClaude();
  await assert.rejects(listClaudeCodeCommands(env, "nobody"), CliSignInError);
});

test("asks the agent's own Claude Code, with hooks and MCP servers off, and reads its answer", async () => {
  const binary = installClaude();
  reply = () => [
    `${JSON.stringify({ type: "system", subtype: "hook_started" })}\n`,
    // The answer may arrive in pieces.
    ...(() => {
      const text = answer([
        { name: "deep-research", description: "Deep research harness", argumentHint: "", builtin: true },
        { name: "code-review", description: "Review a diff", argumentHint: "[target]", builtin: true, aliases: ["review"] },
        { name: "xlsx", description: "Spreadsheets" },
        { name: "pdf", description: "duplicate below" },
        { name: "pdf", description: "PDFs" },
        { name: "has space", description: "not a command" },
        { description: "no name" },
      ]);
      return [text.slice(0, 40), text.slice(40)];
    })(),
  ];
  const list = await listClaudeCodeCommands(env, "cody");
  assert.equal(list.installed, true);
  assert.deepEqual(list.commands, [
    { name: "deep-research", description: "Deep research harness", argumentHint: null, builtin: true, aliases: [] },
    { name: "code-review", description: "Review a diff", argumentHint: "[target]", builtin: true, aliases: ["review"] },
    { name: "xlsx", description: "Spreadsheets", argumentHint: null, builtin: null, aliases: [] },
    { name: "pdf", description: "duplicate below", argumentHint: null, builtin: null, aliases: [] },
  ]);
  const [run] = spawned;
  assert.ok(run);
  assert.equal(run.command, binary);
  assert.deepEqual(run.args, CLAUDE_CODE_LIST_ARGS);
  assert.ok(run.args.includes("--strict-mcp-config"));
  assert.ok(run.args.includes(JSON.stringify({ disableAllHooks: true })));
  assert.equal(run.env.CLAUDE_CONFIG_DIR, join(agentClaudeHome(root, "cody"), "config"));
  assert.equal(run.cwd, agentClaudeHome(root, "cody"));
  assert.deepEqual(run.written, [INITIALIZE_REQUEST]);
  // Stopped as soon as it answered.
  assert.equal(run.ended, true);
});

test("a second look within the minute reuses the first answer", async () => {
  installClaude();
  reply = () => [answer([{ name: "xlsx", description: "Spreadsheets" }])];
  await listClaudeCodeCommands(env, "cody");
  await listClaudeCodeCommands(env, "cody");
  assert.equal(spawned.length, 1);
});

test("an error answer, or an exit without one, is an error", async () => {
  installClaude();
  reply = () => [
    `${JSON.stringify({ type: "control_response", response: { subtype: "error", request_id: "agent-os-list-commands", error: "bad" } })}\n`,
  ];
  await assert.rejects(
    listClaudeCodeCommands(env, "cody"),
    (error) => error instanceof ClaudeCodeCommandsError && error.message === "bad",
  );

  reply = () => [];
  const pending = listClaudeCodeCommands(env, "cody");
  const run = spawned.at(-1);
  assert.ok(run);
  run.exit(1);
  await assert.rejects(pending, ClaudeCodeCommandsError);
});

test("reads only the answer to its own request", () => {
  assert.equal(readInitializeAnswer('{"type":"system","subtype":"init"}'), null);
  assert.equal(readInitializeAnswer(answer([{ name: "x" }], "someone-else").trim()), null);
  assert.equal(readInitializeAnswer("not json agent-os-list-commands"), null);
  assert.deepEqual(readInitializeAnswer(answer([{ name: "/x", description: "d" }]).trim()), [
    { name: "x", description: "d", argumentHint: null, builtin: null, aliases: [] },
  ]);
});
