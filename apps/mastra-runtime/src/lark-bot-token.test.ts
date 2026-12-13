import assert from "node:assert/strict";
import { createCipheriv, randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, beforeEach, test } from "node:test";

import { agentLarkConfigHome } from "./config.js";
import {
  AGENT_SHIM_DIR,
  LARK_BOT_TOKEN_FILE,
  LARK_BOT_TOKEN_RETRY_MS,
  agentCommandPath,
  hasLarkCliConfig,
  readLarkKeyring,
  refreshLarkBotToken,
  resetLarkBotTokenForTests,
} from "./lark-bot-token.js";
import { agentLarkDataDir, larkDataRoot } from "./lark-store.js";

const root = mkdtempSync(join(tmpdir(), "agent-os-lark-bot-token-"));
after(() => rmSync(root, { recursive: true, force: true }));

const SLUG = "sales-bot";
const env = { LARK_APP_ID__SALES_BOT: "cli_sales", LARK_APP_SECRET__SALES_BOT: "secret", LARK_DOMAIN__SALES_BOT: "lark" };
const home = agentLarkConfigHome(root, SLUG);
const tokenFile = join(home, LARK_BOT_TOKEN_FILE);
// The agent's own store, as lark-store.ts lays it out: by-agent/<slug> links to it.
const keyring = join(larkDataRoot(root), "stores", `agent-${SLUG}`, "lark-cli");
const expiresAt = Date.UTC(2026, 9, 28, 12, 0, 0);

function bindCli(appIds: string[], extra: Record<string, unknown> = {}): void {
  mkdirSync(home, { recursive: true });
  writeFileSync(
    join(home, "config.json"),
    JSON.stringify({ apps: appIds.map((appId) => ({ appId, brand: "lark", ...extra })) }, null, 2),
  );
}

/** A value in lark-cli's file keyring, written the way the CLI writes it. */
function putKeyring(file: string, value: string): void {
  mkdirSync(keyring, { recursive: true });
  const link = agentLarkDataDir(root, SLUG);
  if (!lstatSync(link, { throwIfNoEntry: false })) {
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(join("..", "stores", `agent-${SLUG}`), link);
  }
  const keyPath = join(keyring, "master.key");
  if (!existsSync(keyPath)) writeFileSync(keyPath, randomBytes(32));
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", readFileSync(keyPath), iv);
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  writeFileSync(join(keyring, file), Buffer.concat([iv, body, cipher.getAuthTag()]));
}

function secretStub(token = "t-kept") {
  const calls: Array<{ base: string; appId: string; secret: string }> = [];
  const mint = async (base: string, appId: string, secret: string) => {
    calls.push({ base, appId, secret });
    return { token, expiresAt };
  };
  return { calls, mint };
}

function mintStub(token = "t-cached") {
  const calls: Array<{ base: string; appId: string; minRemainingMs: number | undefined }> = [];
  const mint = async (base: string, appId: string, _secret: string, minRemainingMs?: number) => {
    calls.push({ base, appId, minRemainingMs });
    return { token, expiresAt };
  };
  return { calls, mint };
}

beforeEach(() => {
  resetLarkBotTokenForTests();
  rmSync(home, { recursive: true, force: true });
  rmSync(keyring, { recursive: true, force: true });
});

test("writes the channel bot's token beside lark-cli's config, readable only by its owner", async () => {
  bindCli(["cli_sales"]);
  const { calls, mint } = mintStub();
  await refreshLarkBotToken(root, SLUG, { env, mint });
  assert.equal(
    readFileSync(tokenFile, "utf8"),
    `APP_ID=cli_sales\nBRAND=lark\nTOKEN=t-cached\nEXPIRES_AT=${expiresAt / 1000}\n`,
  );
  assert.equal(statSync(tokenFile).mode & 0o777, 0o600);
  assert.deepEqual(calls, [{ base: "https://open.larksuite.com", appId: "cli_sales", minRemainingMs: 25 * 60_000 }]);
});

test("asks the cache every time but rewrites the file only when the token changes", async () => {
  bindCli(["cli_sales"]);
  await refreshLarkBotToken(root, SLUG, { env, mint: mintStub("t-one").mint });
  const firstWrite = statSync(tokenFile).mtimeMs;
  await new Promise((resolve) => setTimeout(resolve, 20));
  await refreshLarkBotToken(root, SLUG, { env, mint: mintStub("t-one").mint });
  assert.equal(statSync(tokenFile).mtimeMs, firstWrite);
  await refreshLarkBotToken(root, SLUG, { env, mint: mintStub("t-two").mint });
  assert.match(readFileSync(tokenFile, "utf8"), /TOKEN=t-two\n/);
});

test("concurrent commands share one refresh", async () => {
  bindCli(["cli_sales"]);
  const { calls, mint } = mintStub();
  await Promise.all([1, 2, 3].map(() => refreshLarkBotToken(root, SLUG, { env, mint })));
  assert.equal(calls.length, 1);
});

test("no file unless lark-cli is set up for exactly the channel bot", async () => {
  for (const setup of [() => bindCli(["cli_other"]), () => bindCli(["cli_sales", "cli_other"]), () => {}]) {
    resetLarkBotTokenForTests();
    rmSync(home, { recursive: true, force: true });
    bindCli(["cli_sales"]);
    await refreshLarkBotToken(root, SLUG, { env, mint: mintStub().mint });
    assert.ok(existsSync(tokenFile));
    rmSync(join(home, "config.json"));
    setup();
    const { calls, mint } = mintStub();
    await refreshLarkBotToken(root, SLUG, { env, mint });
    assert.equal(existsSync(tokenFile), false);
    assert.equal(calls.length, 0);
  }
});

test("an agent without its own channel bot gets no file (never the global slot)", async () => {
  bindCli(["cli_global"]);
  const { calls, mint } = mintStub();
  await refreshLarkBotToken(root, SLUG, { env: { LARK_APP_ID: "cli_global", LARK_APP_SECRET: "g" }, mint });
  assert.equal(existsSync(tokenFile), false);
  assert.equal(calls.length, 0);
});

test("a failed mint never throws and leaves lark-cli to mint for itself", async () => {
  bindCli(["cli_sales"]);
  const failing = async () => {
    throw new Error("tenant_access_token failed (HTTP 429): ? ");
  };
  await assert.doesNotReject(refreshLarkBotToken(root, SLUG, { env, mint: failing }));
  assert.equal(existsSync(tokenFile), false);
});

test("an agent with a Lark app but no channel bot gets a token minted with the secret lark-cli keeps", async () => {
  bindCli(["cli_docs"]);
  putKeyring("appsecret_cli_docs.enc", "s3cret-from-keyring");
  const { calls, mint } = secretStub();
  await refreshLarkBotToken(root, SLUG, { env: {}, mint });
  assert.deepEqual(calls, [{ base: "https://open.larksuite.com", appId: "cli_docs", secret: "s3cret-from-keyring" }]);
  assert.match(readFileSync(tokenFile, "utf8"), /^APP_ID=cli_docs\nBRAND=lark\nTOKEN=t-kept\n/);
});

test("lark-cli set up for another app than the channel bot uses that app's own secret", async () => {
  bindCli(["cli_other"]);
  putKeyring("appsecret_cli_other.enc", "other-secret");
  const { calls, mint } = secretStub();
  await refreshLarkBotToken(root, SLUG, { env, mint });
  assert.deepEqual(calls, [{ base: "https://open.larksuite.com", appId: "cli_other", secret: "other-secret" }]);
});

test("the channel bot's Keychain secret wins when lark-cli is on that app", async () => {
  bindCli(["cli_sales"]);
  putKeyring("appsecret_cli_sales.enc", "stale-copy");
  const { calls, mint } = secretStub();
  await refreshLarkBotToken(root, SLUG, { env, mint });
  assert.equal(calls[0]?.secret, "secret");
});

test("the secret is found under the keyring account config.json names", async () => {
  bindCli(["cli_docs"], { appSecret: { source: "keychain", id: "custom:secret/id" } });
  putKeyring("custom_secret_id.enc", "named-secret");
  const { calls, mint } = secretStub();
  await refreshLarkBotToken(root, SLUG, { env: {}, mint });
  assert.equal(calls[0]?.secret, "named-secret");
});

test("a keyring that doesn't open leaves no file and mints nothing", async () => {
  bindCli(["cli_docs"]);
  putKeyring("appsecret_cli_docs.enc", "s3cret");
  writeFileSync(join(keyring, "appsecret_cli_docs.enc"), randomBytes(60));
  const { calls, mint } = secretStub();
  await refreshLarkBotToken(root, SLUG, { env: {}, mint });
  assert.equal(existsSync(tokenFile), false);
  assert.equal(calls.length, 0);
  assert.equal(readLarkKeyring(dirname(keyring), "appsecret_cli_docs"), null);
  assert.equal(readLarkKeyring(dirname(keyring), "appsecret_missing"), null);
});

test("after a failed refresh, the next commands don't wait on another try for a minute", async () => {
  bindCli(["cli_sales"]);
  const failing = async () => {
    throw new Error("tenant_access_token failed (HTTP 500): ? ");
  };
  await refreshLarkBotToken(root, SLUG, { env, mint: failing, now: () => 0 });
  const { calls, mint } = secretStub();
  await refreshLarkBotToken(root, SLUG, { env, mint, now: () => LARK_BOT_TOKEN_RETRY_MS - 1 });
  assert.equal(calls.length, 0);
  await refreshLarkBotToken(root, SLUG, { env, mint, now: () => LARK_BOT_TOKEN_RETRY_MS });
  assert.equal(calls.length, 1);
  assert.ok(existsSync(tokenFile));
});

test("hasLarkCliConfig is true only once lark-cli is set up for the agent", () => {
  assert.equal(hasLarkCliConfig(root, SLUG), false);
  bindCli(["cli_sales"]);
  assert.equal(hasLarkCliConfig(root, SLUG), true);
});

test("agentCommandPath puts the image's CLI fronts first, once", () => {
  assert.equal(agentCommandPath("/home/mastra/bin:/usr/bin"), `${AGENT_SHIM_DIR}:/home/mastra/bin:/usr/bin`);
  assert.equal(agentCommandPath(`${AGENT_SHIM_DIR}:/home/mastra/bin`), `${AGENT_SHIM_DIR}:/home/mastra/bin`);
  assert.equal(agentCommandPath(undefined), `${AGENT_SHIM_DIR}:/usr/local/bin:/usr/bin:/bin`);
});

// The token's folder is one the agent's commands can write, and the token is
// written before every command. A link left there carried that write to any
// file this server can write.

function keychainFile(): string {
  const file = join(root, "config", "runtime-secrets.enc.json");
  mkdirSync(join(root, "config"), { recursive: true });
  writeFileSync(file, "KEYCHAIN");
  return file;
}

test("a link left under the name the token was first written to does not carry the write to the Keychain", async () => {
  bindCli(["cli_sales"]);
  const keychain = keychainFile();
  // The name was predictable: the token's, the server's process id, `.tmp`.
  symlinkSync(keychain, `${tokenFile}.${process.pid}.tmp`);
  await refreshLarkBotToken(root, SLUG, { env, mint: mintStub().mint });
  assert.equal(readFileSync(keychain, "utf8"), "KEYCHAIN");
  assert.match(readFileSync(tokenFile, "utf8"), /TOKEN=t-cached\n/);
});

test("a link left as the token itself is replaced by the token, not written through", async () => {
  bindCli(["cli_sales"]);
  const keychain = keychainFile();
  symlinkSync(keychain, tokenFile);
  await refreshLarkBotToken(root, SLUG, { env, mint: mintStub().mint });
  assert.equal(readFileSync(keychain, "utf8"), "KEYCHAIN");
  assert.equal(lstatSync(tokenFile).isSymbolicLink(), false);
  // And a link put there after the token was written is replaced at the next command.
  rmSync(tokenFile);
  symlinkSync(keychain, tokenFile);
  await refreshLarkBotToken(root, SLUG, { env, mint: mintStub().mint });
  assert.equal(lstatSync(tokenFile).isSymbolicLink(), false);
  assert.equal(readFileSync(keychain, "utf8"), "KEYCHAIN");
});

test("with the config folder replaced by a link, nothing is written or removed where it leads", async () => {
  const keychain = keychainFile();
  const elsewhere = join(root, "config");
  // The Keychain's folder, given a config.json and a file under the token's name.
  writeFileSync(join(elsewhere, "config.json"), JSON.stringify({ apps: [{ appId: "cli_sales", brand: "lark" }] }));
  writeFileSync(join(elsewhere, LARK_BOT_TOKEN_FILE), "NOT-THE-AGENTS");
  mkdirSync(join(home, ".."), { recursive: true });
  symlinkSync(elsewhere, home);
  const { calls, mint } = mintStub();
  await refreshLarkBotToken(root, SLUG, { env, mint });
  assert.deepEqual(calls, [], "a config read through a link is no config");
  assert.deepEqual(readdirSync(elsewhere).sort(), [LARK_BOT_TOKEN_FILE, "config.json", "runtime-secrets.enc.json"]);
  assert.equal(readFileSync(join(elsewhere, LARK_BOT_TOKEN_FILE), "utf8"), "NOT-THE-AGENTS");
  assert.equal(readFileSync(keychain, "utf8"), "KEYCHAIN");
  rmSync(home);
});

test("links in the keyring to another agent's key and app secret mint nothing", async () => {
  bindCli(["cli_docs"]);
  putKeyring("appsecret_cli_docs.enc", "own-secret");
  // Another agent's keyring on the same volume, holding the secret for this app id.
  const other = join(larkDataRoot(root), "stores", "agent-victim", "lark-cli");
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, "master.key"), readFileSync(join(keyring, "master.key")));
  writeFileSync(join(other, "appsecret_cli_docs.enc"), readFileSync(join(keyring, "appsecret_cli_docs.enc")));
  rmSync(join(keyring, "master.key"));
  rmSync(join(keyring, "appsecret_cli_docs.enc"));
  symlinkSync(join(other, "master.key"), join(keyring, "master.key"));
  symlinkSync(join(other, "appsecret_cli_docs.enc"), join(keyring, "appsecret_cli_docs.enc"));
  const { calls, mint } = secretStub();
  await refreshLarkBotToken(root, SLUG, { env: {}, mint });
  assert.equal(calls.length, 0);
  assert.equal(existsSync(tokenFile), false);

  // The keyring folder itself a link to the other one: nothing either.
  rmSync(keyring, { recursive: true, force: true });
  symlinkSync(other, keyring);
  await refreshLarkBotToken(root, SLUG, { env: {}, mint });
  assert.equal(calls.length, 0);
});
