import assert from "node:assert/strict";
import { test } from "node:test";

import { appNameFromAuthStatus, stageFromAuthStatus } from "./lark-auth";

// Pins stage detection against REAL lark-cli 1.0.68 `auth status --json`
// envelopes captured from a live runtime (2026-07-19). The regression this
// guards: the top-level payload carries `appId` even with no user logged
// in, which the legacy heuristic read as authenticated — so after a
// disconnect (auth logout) the card showed connected forever.

test("configured app with NO user logged in → login stage", () => {
  assert.equal(
    stageFromAuthStatus({
      appId: "cli_example_app",
      brand: "lark",
      defaultAs: "auto",
      identities: {
        bot: { status: "ready", available: true, message: "Bot identity: ready" },
        user: {
          status: "missing",
          available: false,
          message: "User identity: missing (no user logged in)",
          hint: "run: lark-cli auth login --help",
        },
      },
      identity: "bot",
    }),
    "login",
  );
});

test("user identity available → ready", () => {
  assert.equal(
    stageFromAuthStatus({
      appId: "cli_example_app",
      identities: {
        bot: { status: "ready", available: true },
        user: { status: "ready", available: true, message: "User identity: ready" },
      },
    }),
    "ready",
  );
});

test("not-configured error envelope → login (older-CLI fallback heuristic)", () => {
  assert.equal(
    stageFromAuthStatus({
      ok: false,
      error: { type: "config", subtype: "not_configured", message: "not configured" },
    }),
    "login",
  );
  assert.equal(stageFromAuthStatus(null), "login");
});

test("older CLI without identities falls back to the multi-signal heuristic", () => {
  assert.equal(stageFromAuthStatus({ user_id: "ou_123", status: "logged in" }), "ready");
  assert.equal(stageFromAuthStatus({ status: "logged out" }), "login");
});

// Pins app-name extraction against a REAL lark-cli 1.0.68 `auth status
// --verify` envelope (2026-07-20). The bot display name lives at
// `identities.bot.appName` and ONLY there — `api GET /open-apis/bot/v3/info`
// prints `data: {}` because that endpoint returns its payload as top-level
// `bot`, which the CLI's success envelope drops.
test("auth status --verify envelope → bot app name", () => {
  assert.equal(
    appNameFromAuthStatus({
      appId: "cli_example_app",
      brand: "lark",
      defaultAs: "auto",
      identities: {
        bot: {
          status: "ready",
          available: true,
          verified: true,
          message: "Bot identity: ready",
          openId: "ou_687df11967ed3cbe9c38c0bd51980382",
          appName: "Wei's Lark Agent",
        },
        user: { status: "missing", available: false },
      },
      identity: "bot",
      verified: true,
    }),
    "Wei's Lark Agent",
  );
});

test("no bot identity / blank name → null", () => {
  assert.equal(appNameFromAuthStatus(null), null);
  assert.equal(appNameFromAuthStatus({ identities: {} }), null);
  assert.equal(
    appNameFromAuthStatus({ identities: { bot: { appName: "  " } } }),
    null,
  );
});

// --- Bot-first setup (2026-10-26) ---------------------------------------------
//
// A fake lark-cli on a throwaway MASTRA_ROOT: `config init` records its argv and
// stdin and "configures" the app, `config show` reports it, and `auth status`
// says the bot works with no user signed in — the state one computer's SFA was in.

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { channelLarkApp, larkAuthStart } from "./lark-auth";

// Logs in its own config folder: the one folder of the agent's it is sure to
// see, run by this server inside the agent's sandbox or not.
const FAKE_CLI = `#!/bin/bash
mkdir -p "$LARKSUITE_CLI_CONFIG_DIR"
echo "$*" >> "$LARKSUITE_CLI_CONFIG_DIR/cli.log"
STATE="$LARKSUITE_CLI_CONFIG_DIR/fake-app"
case "$1 $2" in
  "config show")
    if [ -f "$STATE" ]; then read -r app brand < "$STATE"; printf '{"appId":"%s","brand":"%s"}\\n' "$app" "$brand";
    else echo '{"ok":false,"error":{"type":"config","message":"not configured"}}'; exit 2; fi ;;
  "config init")
    secret=$(cat); app=""; brand=""
    while [ $# -gt 0 ]; do case "$1" in --app-id) app=$2; shift;; --brand) brand=$2; shift;; esac; shift; done
    mkdir -p "$LARKSUITE_CLI_CONFIG_DIR"; echo "$app $brand" > "$STATE"; printf '%s' "$secret" > "$LARKSUITE_CLI_CONFIG_DIR/stdin.log"
    echo '{"ok":true}' ;;
  "auth status")
    echo '{"identities":{"bot":{"available":true,"status":"ready","appName":"SFA"},"user":{"available":false,"status":"missing"}}}' ;;
  *) echo '{}' ;;
esac
`;

function fakeRoot(t: { after: (fn: () => void) => void }, env: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "lark-auth-"));
  mkdirSync(join(root, "bin"), { recursive: true });
  writeFileSync(join(root, "bin", "lark-cli"), FAKE_CLI);
  chmodSync(join(root, "bin", "lark-cli"), 0o755);
  const vars = { MASTRA_ROOT: root, ...env };
  const prior = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  t.after(() => {
    for (const [k, v] of Object.entries(prior)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(root, { recursive: true, force: true });
  });
  return root;
}

const larkHome = (root: string) => join(root, "agents", "sfa-test", ".config", "lark");
const cliLog = (root: string) =>
  existsSync(join(larkHome(root), "cli.log")) ? readFileSync(join(larkHome(root), "cli.log"), "utf8") : "";

test("an agent with a Lark channel bot binds lark-cli to it — no QR, no second app", async (t) => {
  const root = fakeRoot(t, {
    LARK_APP_ID__SFA_TEST: "cli_channel",
    LARK_APP_SECRET__SFA_TEST: "s3cret",
    LARK_DOMAIN__SFA_TEST: "lark",
  });

  const result = await larkAuthStart("sfa-test", {});

  assert.equal(result.status, "ready");
  assert.equal(result.url, null);
  assert.match(result.message, /acts as its bot, SFA \(cli_channel\)/);
  assert.match(result.message, /https:\/\/open\.larksuite\.com\/app\/cli_channel\/auth/);
  const log = cliLog(root);
  assert.match(log, /^config init --app-id cli_channel --app-secret-stdin --brand lark$/m);
  assert.doesNotMatch(log, /--new|auth login/, "never mints an app or starts a personal login");
  assert.doesNotMatch(log, /s3cret/, "the secret never rides on argv");
  assert.equal(readFileSync(join(larkHome(root), "stdin.log"), "utf8"), "s3cret");
});

test("a working bot is a finished setup: no personal sign-in unless asked", async (t) => {
  const root = fakeRoot(t, { LARK_APP_ID__SFA_TEST: "cli_channel", LARK_APP_SECRET__SFA_TEST: "s3cret" });
  await larkAuthStart("sfa-test", {});

  const again = await larkAuthStart("sfa-test", {});
  assert.equal(again.status, "ready");
  assert.equal(again.stage, "login", "the stage the connect card reads stays 'app bound, no user'");

  const grant = await larkAuthStart("sfa-test", { domains: ["base"] });
  assert.equal(grant.status, "user_sign_in_not_requested");
  assert.match(grant.message, /sign_in_as_user: true/);
  assert.doesNotMatch(cliLog(root), /auth login/);
});

test("the flag is what starts a personal sign-in", async (t) => {
  const root = fakeRoot(t, { LARK_APP_ID__SFA_TEST: "cli_channel", LARK_APP_SECRET__SFA_TEST: "s3cret" });
  await larkAuthStart("sfa-test", {});
  // The fake prints no verification URL, so the start reports a capture
  // failure — what matters is that it went for the device flow at all.
  await larkAuthStart("sfa-test", { domains: ["mail"], userSignIn: true });
  assert.match(cliLog(root), /^auth login --no-wait --json --domain mail$/m);
});

test("a lark-cli bot that isn't the channel bot is called out", async (t) => {
  const root = fakeRoot(t, { LARK_APP_ID__SFA_TEST: "cli_channel", LARK_APP_SECRET__SFA_TEST: "s3cret" });
  // Configured before bot-first: its own app, as `config init --new` left SFA.
  const home = join(root, "agents", "sfa-test", ".config", "lark");
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "fake-app"), "cli_other lark\n");

  const result = await larkAuthStart("sfa-test", {});
  assert.equal(result.status, "ready");
  assert.match(result.message, /different Lark bot \(cli_channel\) than the one its lark-cli acts as \(cli_other\)/);
  assert.doesNotMatch(cliLog(root), /config init/, "an existing config is never overwritten");
});

test("channelLarkApp reads only the agent's own channel secrets", () => {
  assert.equal(channelLarkApp("x", { LARK_APP_ID: "cli_global", LARK_APP_SECRET: "g" }), null);
  assert.deepEqual(channelLarkApp("my-agent", { LARK_APP_ID__MY_AGENT: "cli_a", LARK_APP_SECRET__MY_AGENT: "s" }), {
    appId: "cli_a",
    appSecret: "s",
    brand: "feishu",
  });
  assert.equal(channelLarkApp(null, {}), null);
});

// --- A visitor's turn (visitor-turn.ts): the bot's status and nothing else ---

import { visitorLarkAuthRefusal } from "./lark-auth";

test("a visitor can't sign a Lark account in to the agent, or have a Lark app made for it", async () => {
  const ready = async () => "ready" as const;
  for (const input of [{ sign_in_as_user: true }, { domains: ["docs"] }, { scopes: ["docx:document:readonly"] }]) {
    const refused = await visitorLarkAuthRefusal(input, ready);
    assert.equal(refused?.status, "user_sign_in_not_requested");
    assert.equal(refused?.url, null, "nothing was started, so there is no link to show");
  }
  const noApp = await visitorLarkAuthRefusal({}, async () => "config" as const);
  assert.equal(noApp?.status, "needs_config");
  assert.equal(noApp?.url, null);
  // A bot that is set up: the tool goes on and reports it.
  assert.equal(await visitorLarkAuthRefusal({}, ready), null);
  assert.equal(await visitorLarkAuthRefusal({ sign_in_as_user: false, domains: [], scopes: null }, ready), null);
});

// --- lark-cli run by this server for an agent (larkCliRun) ---

import { spawnSync } from "node:child_process";
import { symlinkSync } from "node:fs";

import { commandSandboxAvailable } from "../command-sandbox.js";
import { ensureAgentLarkStore } from "../lark-store.js";
import { larkAuthStatus, larkCliRun, larkUserIdentity } from "./lark-auth";

const READS_KEYRING = `#!/bin/sh
for f in master.key own.enc; do printf '%s=' "$f"; cat "$LARKSUITE_CLI_DATA_DIR/lark-cli/$f" 2>/dev/null; echo; done
printf 'secret-in-env=%s\\n' "\${FUNFO_GATEWAY_SECRET:-none}"
`;

test(
  "the server's lark-cli sees the agent's own keyring and nothing a link in it points at, and none of the server's secrets",
  { skip: !commandSandboxAvailable() },
  (t) => {
    const root = fakeRoot(t, { MASTRA_SANDBOX_ISOLATION: "bwrap", FUNFO_GATEWAY_SECRET: "server-secret" });
    writeFileSync(join(root, "bin", "lark-cli"), READS_KEYRING);
    const victim = ensureAgentLarkStore(root, "victim", join(root, "no-legacy"))!;
    writeFileSync(join(victim, "lark-cli", "master.key"), "VICTIM-KEY");
    const mine = ensureAgentLarkStore(root, "mine", join(root, "no-legacy"))!;
    writeFileSync(join(mine, "lark-cli", "own.enc"), "MINE");
    symlinkSync(join(victim, "lark-cli", "master.key"), join(mine, "lark-cli", "master.key"));

    const read = () => {
      const run = larkCliRun("mine", []);
      const result = spawnSync(run.command, run.args, { env: run.env, encoding: "utf8" });
      return `${result.stdout}${result.stderr}`;
    };
    let out = read();
    assert.match(out, /own\.enc=MINE/);
    assert.doesNotMatch(out, /VICTIM-KEY/);
    assert.match(out, /secret-in-env=none/);

    // The keyring folder itself swapped for a link to the other agent's.
    rmSync(join(mine, "lark-cli"), { recursive: true, force: true });
    symlinkSync(join(victim, "lark-cli"), join(mine, "lark-cli"));
    out = read();
    assert.doesNotMatch(out, /VICTIM-KEY/);
  },
);

test("with commands off because the sandbox did not start, this server does not run lark-cli for an agent either", () => {
  const prior = { iso: process.env.MASTRA_SANDBOX_ISOLATION, open: process.env.MASTRA_SANDBOX_FAIL_OPEN };
  process.env.MASTRA_SANDBOX_ISOLATION = "bwrap";
  delete process.env.MASTRA_SANDBOX_FAIL_OPEN;
  try {
    if (commandSandboxAvailable()) return;
    const run = larkCliRun("mine", ["auth", "status"]);
    assert.equal(run.command, "/bin/sh");
    assert.match(run.args.join(" "), /command sandbox did not start/);
  } finally {
    if (prior.iso === undefined) delete process.env.MASTRA_SANDBOX_ISOLATION;
    else process.env.MASTRA_SANDBOX_ISOLATION = prior.iso;
    if (prior.open !== undefined) process.env.MASTRA_SANDBOX_FAIL_OPEN = prior.open;
  }
});

test("a refused lark-cli is reported as such, never as a Lark that is not set up", { skip: commandSandboxAvailable() }, async (t) => {
  // Off Linux the sandbox can't start, so with it asked for, commands are off.
  const root = fakeRoot(t, { MASTRA_SANDBOX_ISOLATION: "bwrap", MASTRA_SANDBOX_FAIL_OPEN: "" });
  const started = await larkAuthStart("sfa-test", {});
  assert.equal(started.status, "unavailable");
  assert.match(started.message, /command sandbox did not start/);
  assert.equal(cliLog(root), "", "lark-cli never ran, so no config init --new either");
  const status = await larkAuthStatus("sfa-test");
  assert.match(status.unavailable ?? "", /command sandbox did not start/);
  assert.equal(await larkUserIdentity("sfa-test"), null);
});

test("a link in place of the agent's Lark settings folder: lark-cli is not started", { skip: !commandSandboxAvailable() }, (t) => {
  const root = fakeRoot(t, { MASTRA_SANDBOX_ISOLATION: "bwrap" });
  const elsewhere = join(root, "elsewhere");
  mkdirSync(elsewhere, { recursive: true });
  mkdirSync(join(root, "agents", "mine", ".config"), { recursive: true });
  symlinkSync(elsewhere, join(root, "agents", "mine", ".config", "lark"));
  const run = larkCliRun("mine", ["auth", "status"]);
  assert.match(run.refusal ?? "", /replaced with a link/);
  assert.equal(run.command, "/bin/sh");
});
