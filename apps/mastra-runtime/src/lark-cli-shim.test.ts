// The image's lark-cli front (shims/lark-cli), run against a stand-in CLI that
// prints what it was handed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const SHIM = resolve(fileURLToPath(import.meta.url), "../../shims/lark-cli");
const root = mkdtempSync(join(tmpdir(), "agent-os-lark-shim-"));
after(() => rmSync(root, { recursive: true, force: true }));

mkdirSync(join(root, "bin"));
writeFileSync(
  join(root, "bin", "lark-cli"),
  '#!/bin/sh\necho "app=${LARKSUITE_CLI_APP_ID:-} token=${LARKSUITE_CLI_TENANT_ACCESS_TOKEN:-} brand=${LARKSUITE_CLI_BRAND:-} args=$*"\n',
);
chmodSync(join(root, "bin", "lark-cli"), 0o755);
const config = join(root, "agents", "sales-bot", ".config", "lark");
mkdirSync(config, { recursive: true });
writeFileSync(join(config, "config.json"), JSON.stringify({ apps: [{ appId: "cli_sales", brand: "lark" }] }, null, 2));

function tokenFile(expiresIn: number, appId = "cli_sales"): void {
  const expiresAt = Math.floor(Date.now() / 1000) + expiresIn;
  writeFileSync(join(config, "agent-os-bot-token"), `APP_ID=${appId}\nBRAND=lark\nTOKEN=t-kept\nEXPIRES_AT=${expiresAt}\n`);
}

function run(args: string[], env: Record<string, string> = {}) {
  const result = spawnSync("sh", [SHIM, ...args], {
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", MASTRA_ROOT: root, LARKSUITE_CLI_CONFIG_DIR: config, ...env },
  });
  return { status: result.status, out: result.stdout.trim(), err: result.stderr.trim() };
}

const KEPT = "app=cli_sales token=t-kept brand=lark";
const NONE = "app= token= brand=";

test("a bot command gets the kept token, args untouched", () => {
  tokenFile(3600);
  assert.equal(run(["im", "+chat-list", "--as", "bot"]).out, `${KEPT} args=im +chat-list --as bot`);
  assert.equal(run(["base", "+field-list", "--as=bot"]).out, `${KEPT} args=base +field-list --as=bot`);
  assert.equal(run(["im", "+messages-send", "--text", "a b", "--as", "bot"]).out, `${KEPT} args=im +messages-send --text a b --as bot`);
});

test("user, auto, unspecified and profile commands run as they are", () => {
  tokenFile(3600);
  for (const args of [["docs", "+fetch", "--as", "user"], ["im", "+chat-list"], ["im", "+chat-list", "--as", "auto"], ["im", "+chat-list", "--as", "bot", "--profile", "other"], ["auth", "status"]]) {
    assert.equal(run(args).out, `${NONE} args=${args.join(" ")}`);
  }
});

test("a token close to expiry, or for an app lark-cli isn't set up for, isn't used", () => {
  tokenFile(60);
  assert.equal(run(["im", "+chat-list", "--as", "bot"]).out, `${NONE} args=im +chat-list --as bot`);
  tokenFile(3600, "cli_other");
  assert.equal(run(["im", "+chat-list", "--as", "bot"]).out, `${NONE} args=im +chat-list --as bot`);
  rmSync(join(config, "agent-os-bot-token"));
  assert.equal(run(["im", "+chat-list", "--as", "bot"]).out, `${NONE} args=im +chat-list --as bot`);
});

test("credentials the caller set win", () => {
  tokenFile(3600);
  assert.equal(
    run(["im", "+chat-list", "--as", "bot"], { LARKSUITE_CLI_APP_ID: "cli_mine", LARKSUITE_CLI_TENANT_ACCESS_TOKEN: "t-mine" }).out,
    "app=cli_mine token=t-mine brand= args=im +chat-list --as bot",
  );
});

test("without the installed CLI it reports the command missing", () => {
  const result = spawnSync("sh", [SHIM, "--version"], {
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", MASTRA_ROOT: join(root, "nowhere") },
  });
  assert.equal(result.status, 127);
  assert.match(result.stderr, /lark-cli: command not found/);
});

test("without a volume copy, the built-in lark-cli runs; with neither, it says it isn't installed", () => {
  const empty = mkdtempSync(join(tmpdir(), "agent-os-lark-shim-empty-"));
  const builtIn = mkdtempSync(join(tmpdir(), "agent-os-lark-shim-builtin-"));
  try {
    writeFileSync(join(builtIn, "lark-cli"), '#!/bin/sh\necho "built-in args=$*"\n');
    chmodSync(join(builtIn, "lark-cli"), 0o755);
    const fallback = run(["auth", "status"], { MASTRA_ROOT: empty, AGENT_OS_BUILTIN_CLI_BIN: builtIn });
    assert.equal(fallback.status, 0);
    assert.equal(fallback.out, "built-in args=auth status");
    // The volume copy (what Settings → CLI → Update writes) wins over the built-in one.
    assert.match(run(["auth", "status"], { AGENT_OS_BUILTIN_CLI_BIN: builtIn }).out, /^app=/);
    const missing = run(["auth", "status"], { MASTRA_ROOT: empty, AGENT_OS_BUILTIN_CLI_BIN: join(empty, "none") });
    assert.equal(missing.status, 127);
    assert.match(missing.err, /isn't installed/);
  } finally {
    rmSync(empty, { recursive: true, force: true });
    rmSync(builtIn, { recursive: true, force: true });
  }
});
