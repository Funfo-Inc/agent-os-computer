import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import {
  agentLarkDataDir,
  ensureAgentLarkStore,
  larkDataRoot,
  migrateLegacyLarkStore,
  removeAgentLarkStore,
  resetLarkStoreMigrationForTests,
} from "./lark-store.js";

let scratch: string;
let root: string;
let legacy: string;

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), "lark-store-"));
  root = join(scratch, "volume");
  legacy = join(scratch, "home", ".local", "share", "lark-cli");
  mkdirSync(legacy, { recursive: true });
  // The shared store: two apps' secrets, three users' tokens.
  for (const name of [
    "master.key",
    "appsecret_cli_a.enc",
    "appsecret_cli_b.enc",
    "cli_a_ou_1.enc",
    "cli_a_ou_2.enc",
    "cli_b_ou_3.enc",
  ]) {
    writeFileSync(join(legacy, name), `legacy ${name}`);
  }
  resetLarkStoreMigrationForTests();
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function configure(slug: string, apps: Array<{ appId: string; users?: string[] }>): void {
  const home = join(root, "agents", slug, ".config", "lark");
  mkdirSync(home, { recursive: true });
  writeFileSync(
    join(home, "config.json"),
    JSON.stringify({
      apps: apps.map(({ appId, users = [] }) => ({
        appId,
        appSecret: { source: "keychain", id: `appsecret_${appId}` },
        brand: "lark",
        users: users.map((userOpenId) => ({ userOpenId, userName: "someone" })),
      })),
    }),
  );
}

function keyring(slug: string): string[] {
  return readdirSync(join(agentLarkDataDir(root, slug), "lark-cli")).sort();
}

test("migration gives each Lark agent the files its config names, agents on one app sharing a store", () => {
  configure("alpha", [{ appId: "cli_a", users: ["ou_1"] }]);
  configure("beta", [{ appId: "cli_a", users: ["ou_2"] }]);
  configure("gamma", [{ appId: "cli_b" }]);
  mkdirSync(join(root, "agents", "plain"), { recursive: true });

  migrateLegacyLarkStore(root, legacy);

  assert.deepEqual(keyring("alpha"), ["appsecret_cli_a.enc", "cli_a_ou_1.enc", "cli_a_ou_2.enc", "master.key"]);
  assert.equal(realpathSync(agentLarkDataDir(root, "beta")), realpathSync(agentLarkDataDir(root, "alpha")));
  assert.equal(readlinkSync(agentLarkDataDir(root, "alpha")), join("..", "stores", "app-cli_a"));
  // gamma's app has no signed-in user: just the secret. cli_b's user token is
  // not named by anyone's config, so it stays behind.
  assert.deepEqual(keyring("gamma"), ["appsecret_cli_b.enc", "master.key"]);
  assert.equal(existsSync(agentLarkDataDir(root, "plain")), false);
  // The old store is untouched.
  assert.equal(readdirSync(legacy).length, 6);
});

test("migration runs once per volume and never overwrites", () => {
  configure("alpha", [{ appId: "cli_a", users: ["ou_1"] }]);
  migrateLegacyLarkStore(root, legacy);
  const store = join(agentLarkDataDir(root, "alpha"), "lark-cli");
  writeFileSync(join(store, "appsecret_cli_a.enc"), "refreshed");
  rmSync(join(store, "cli_a_ou_1.enc")); // signed out since

  resetLarkStoreMigrationForTests();
  migrateLegacyLarkStore(root, legacy);

  assert.equal(readFileSync(join(store, "appsecret_cli_a.enc"), "utf8"), "refreshed");
  assert.equal(existsSync(join(store, "cli_a_ou_1.enc")), false, "a sign-out is not undone");
  assert.ok(existsSync(join(larkDataRoot(root), ".migrated-v1")));
});

test("a store with another master.key gets nothing copied into it", () => {
  configure("alpha", [{ appId: "cli_a", users: ["ou_1"] }]);
  const store = join(larkDataRoot(root), "stores", "app-cli_a", "lark-cli");
  mkdirSync(store, { recursive: true });
  writeFileSync(join(store, "master.key"), "another key");

  migrateLegacyLarkStore(root, legacy);

  assert.deepEqual(keyring("alpha"), ["master.key"]);
  assert.equal(readFileSync(join(store, "master.key"), "utf8"), "another key");
});

test("an agent without a store gets its own on first use", () => {
  configure("alpha", [{ appId: "cli_a" }]);
  mkdirSync(join(root, "agents", "fresh"), { recursive: true });

  const store = ensureAgentLarkStore(root, "fresh", legacy);

  assert.equal(store, realpathSync(join(larkDataRoot(root), "stores", "agent-fresh")));
  assert.deepEqual(keyring("fresh"), []);
  assert.equal(ensureAgentLarkStore(root, "fresh", legacy), store);
  // First use migrated the volume too.
  assert.ok(keyring("alpha").includes("appsecret_cli_a.enc"));
});

test("a link that leads anywhere but a store is replaced", () => {
  migrateLegacyLarkStore(root, legacy);
  const link = agentLarkDataDir(root, "alpha");
  mkdirSync(join(root, "agents", "other"), { recursive: true });
  mkdirSync(join(root, ".lark-data", "by-agent"), { recursive: true });
  symlinkSync(join(root, "agents", "other"), link);

  const store = ensureAgentLarkStore(root, "alpha", legacy);

  assert.equal(store, realpathSync(join(larkDataRoot(root), "stores", "agent-alpha")));
  assert.equal(readlinkSync(link), join("..", "stores", "agent-alpha"));
});

test("a real directory where the link belongs is moved aside, not deleted", () => {
  migrateLegacyLarkStore(root, legacy);
  const link = agentLarkDataDir(root, "alpha");
  mkdirSync(join(link, "lark-cli"), { recursive: true });
  writeFileSync(join(link, "lark-cli", "master.key"), "written before the link");

  ensureAgentLarkStore(root, "alpha", legacy);

  assert.equal(readlinkSync(link), join("..", "stores", "agent-alpha"));
  const aside = readdirSync(join(root, ".lark-data", "by-agent")).find((name) => name.startsWith("alpha.stray-"));
  assert.ok(aside, "kept aside");
});

test("slugs that could leave the store tree are refused", () => {
  assert.equal(ensureAgentLarkStore(root, "../escape", legacy), null);
  assert.equal(ensureAgentLarkStore(root, "a/b", legacy), null);
});

test("deleting an agent drops its own store, and a shared one only with its last agent", () => {
  configure("alpha", [{ appId: "cli_a" }]);
  configure("beta", [{ appId: "cli_a" }]);
  migrateLegacyLarkStore(root, legacy);
  ensureAgentLarkStore(root, "solo", legacy);
  const stores = join(larkDataRoot(root), "stores");

  removeAgentLarkStore(root, "solo");
  assert.equal(existsSync(join(stores, "agent-solo")), false);
  assert.equal(existsSync(agentLarkDataDir(root, "solo")), false);

  removeAgentLarkStore(root, "alpha");
  assert.ok(existsSync(join(stores, "app-cli_a")), "beta still uses it");
  removeAgentLarkStore(root, "beta");
  assert.equal(existsSync(join(stores, "app-cli_a")), false);
});
