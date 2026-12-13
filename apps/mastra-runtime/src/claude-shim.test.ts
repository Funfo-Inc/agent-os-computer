// The image's `claude` front (shims/claude): what it signs Claude Code in
// with, run against a stand-in CLI that prints what it was handed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const SHIM = resolve(fileURLToPath(import.meta.url), "../../shims/claude");
const root = mkdtempSync(join(tmpdir(), "agent-os-claude-shim-"));
after(() => rmSync(root, { recursive: true, force: true }));

const bin = join(root, "opt", "claude-code", "node_modules", ".bin");
mkdirSync(bin, { recursive: true });
writeFileSync(
  join(bin, "claude"),
  '#!/bin/sh\necho "oauth=${CLAUDE_CODE_OAUTH_TOKEN:-} key=${ANTHROPIC_API_KEY:-} base=${ANTHROPIC_BASE_URL:-} bearer=${ANTHROPIC_AUTH_TOKEN:-} args=$*"\n',
);
chmodSync(join(bin, "claude"), 0o755);
const home = join(root, "agents", "cody", ".config", "claude-code");
const RELAY = "http://127.0.0.1:41234";
const RELAY_KEY = `agentos-claude.cody.1999999999.${"a".repeat(43)}`;
const API_KEY_ON = { AGENT_OS_CLAUDE_AUTH: "api-key", AGENT_OS_CLAUDE_KEY: RELAY_KEY };

beforeEach(() => {
  rmSync(home, { recursive: true, force: true });
  mkdirSync(join(home, "config"), { recursive: true });
});

function run(env: Record<string, string> = {}) {
  const result = spawnSync("sh", [SHIM, "-p", "hi"], {
    encoding: "utf8",
    cwd: root,
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      MASTRA_ROOT: root,
      FUNFO_CLAUDE_HOME: home,
      AGENT_OS_CLAUDE_API: RELAY,
      ...env,
    },
  });
  return { status: result.status, out: result.stdout.trim(), err: result.stderr.trim() };
}

test("a Claude plan's token is used when API key is off", () => {
  writeFileSync(join(home, "token"), "sk-ant-oat01-plan\n");
  assert.equal(run().out, "oauth=sk-ant-oat01-plan key= base= bearer= args=-p hi");
});

test("a sign-in made on the agent computer comes next", () => {
  writeFileSync(join(home, "config", ".credentials.json"), "{}");
  assert.equal(run().out, "oauth= key= base= bearer= args=-p hi");
});

test("API key on: Claude Code goes through the relay with the message's relay key, over any plan", () => {
  writeFileSync(join(home, "token"), "sk-ant-oat01-plan\n");
  writeFileSync(join(home, "config", ".credentials.json"), "{}");
  assert.equal(
    run({ ...API_KEY_ON, ANTHROPIC_AUTH_TOKEN: "stray", CLAUDE_CODE_OAUTH_TOKEN: "stray" }).out,
    `oauth= key=${RELAY_KEY} base=${RELAY} bearer= args=-p hi`,
  );
});

test("API key on without the message's relay key, or without the relay, runs nothing", () => {
  writeFileSync(join(home, "token"), "sk-ant-oat01-plan\n");
  for (const env of [{ AGENT_OS_CLAUDE_AUTH: "api-key" }, { ...API_KEY_ON, AGENT_OS_CLAUDE_API: "" }]) {
    const refused = run(env);
    assert.equal(refused.status, 1);
    assert.equal(refused.out, "");
    assert.match(refused.err, /send the message again with API key on/);
  }
});

test("no plan and API key off: never the key, and it says what to do", () => {
  const nothing = run({ AGENT_OS_CLAUDE_KEY: RELAY_KEY });
  assert.equal(nothing.status, 1);
  assert.equal(nothing.out, "");
  assert.match(nothing.err, /claude_code_pull_token/);
  assert.match(nothing.err, /API key turned on in the model picker/);
});
