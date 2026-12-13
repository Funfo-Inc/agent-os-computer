import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, beforeEach, test } from "node:test";

import { agentLarkConfigHome } from "./config.js";
import {
  dropUnlistedLarkSignInBackup,
  listedSignIn,
  loggedRenewals,
  restoreLarkSignIn,
  signInRestoredNote,
  signInTokenPresent,
  snapshotLarkSignIn,
  sweepLarkSignInBackups,
} from "./lark-signin-guard.js";
import {
  checkLarkSignIn,
  noteLarkSignInAfterCommand,
  resetLarkSignInWatchForTests,
  sweepLarkSignIns,
  type LarkSignInEnded,
} from "./lark-signin-watch.js";
import { agentLarkDataDir, larkDataRoot, larkSignInBackupDir, larkSignInWatchFile, removeAgentLarkStore } from "./lark-store.js";

const root = mkdtempSync(join(tmpdir(), "agent-os-lark-guard-"));
after(() => rmSync(root, { recursive: true, force: true }));

const APP = "cli_docs";
const USER = "ou_person";
const STORE = `app-${APP}`;
const TOKEN = `${APP}_${USER}.enc`;
const KEY_RECORD = "dpop_key_v1_079c6da8.enc";
const KEY_FILE = "keysigner/software-file/15e8fa54.json";
const storeDir = join(larkDataRoot(root), "stores", STORE);
const keyring = join(storeDir, "lark-cli");
const backup = larkSignInBackupDir(root, STORE);
const T0 = Date.UTC(2026, 10, 10, 14, 0, 0);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function put(path: string, body: string, mode = 0o600): void {
  const file = join(keyring, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
  chmodSync(file, mode);
}

/** An agent on the shared store, with the person signed in (or signed out). */
function agent(slug: string, signedIn = true): void {
  const home = agentLarkConfigHome(root, slug);
  mkdirSync(home, { recursive: true });
  const users = signedIn ? [{ userOpenId: USER, userName: "Wei" }] : [];
  writeFileSync(join(home, "config.json"), JSON.stringify({ apps: [{ appId: APP, brand: "lark", users }] }));
  const link = agentLarkDataDir(root, slug);
  mkdirSync(dirname(link), { recursive: true });
  if (!existsSync(link)) symlinkSync(join("..", "stores", STORE), link);
}

/** The keyring as lark-cli leaves it with a working, key-bound sign-in. */
function workingKeyring(tokenAt = T0 - 2 * 60 * MINUTE): void {
  put("master.key", "k".repeat(32), 0o660);
  put(`appsecret_${APP}.enc`, "app-secret");
  put("dpop_key_v1_tat-abc.enc", "bot-key-record");
  put("keysigner/key_store.lock", "");
  put(TOKEN, "sign-in-v1");
  put(KEY_RECORD, "key-record-v1");
  put(KEY_FILE, "private-key-v1");
  utimesSync(join(keyring, TOKEN), tokenAt / 1000, tokenAt / 1000);
}

/** What lark-cli's `deleteStoredToken` removes: the sign-in, its key record, and the key. */
function cliDeletesSignIn(): void {
  for (const path of [TOKEN, KEY_RECORD, KEY_FILE]) rmSync(join(keyring, path), { force: true });
}

function logRenewals(slug: string, entries: Array<[at: number, status: number]>): void {
  const dir = join(agentLarkConfigHome(root, slug), "logs");
  mkdirSync(dir, { recursive: true });
  const byDay = new Map<string, string[]>();
  for (const [at, status] of entries) {
    const iso = new Date(at).toISOString();
    const line = `[lark-cli] auth-response: time=${iso.replace("Z", "456789Z")} path=/oauth/v3/token status=${status} x-tt-logid=2026ABC cmdline=/home/mastra/bin/lark-cli auth status ...`;
    byDay.set(iso.slice(0, 10), [...(byDay.get(iso.slice(0, 10)) ?? []), line]);
  }
  for (const [day, lines] of byDay) writeFileSync(join(dir, `auth-${day}.log`), `${lines.join("\n")}\n`);
}

const at = (ms: number) => ({ now: () => ms });

beforeEach(() => {
  resetLarkSignInWatchForTests();
  rmSync(join(root, "agents"), { recursive: true, force: true });
  rmSync(larkDataRoot(root), { recursive: true, force: true });
});

test("keeps a copy of the keyring beside the stores, without lark-cli's lock files", () => {
  agent("brief");
  workingKeyring();
  snapshotLarkSignIn(root, "brief", at(T0));
  assert.equal(readFileSync(join(backup, "files", TOKEN), "utf8"), "sign-in-v1");
  assert.equal(readFileSync(join(backup, "files", KEY_FILE), "utf8"), "private-key-v1");
  assert.equal(existsSync(join(backup, "files", "keysigner/key_store.lock")), false);
  assert.equal(statSync(join(backup, "files", TOKEN)).mode & 0o777, 0o600);
  assert.equal(statSync(join(backup, "files", "master.key")).mode & 0o777, 0o600);
  assert.equal(backup.startsWith(storeDir), false);
  const manifest = JSON.parse(readFileSync(join(backup, "manifest.json"), "utf8"));
  assert.equal(manifest.takenAt, T0);
  assert.equal(manifest.tokenFile, TOKEN);
  assert.equal(manifest.files.find((file: { path: string }) => file.path === "master.key").mode, 0o660);
});

test("takes the copy again only when lark-cli has rewritten the sign-in", () => {
  agent("brief");
  workingKeyring();
  snapshotLarkSignIn(root, "brief", at(T0));
  snapshotLarkSignIn(root, "brief", at(T0 + MINUTE));
  assert.equal(JSON.parse(readFileSync(join(backup, "manifest.json"), "utf8")).takenAt, T0);

  put(TOKEN, "sign-in-v2-renewed");
  snapshotLarkSignIn(root, "brief", at(T0 + 2 * MINUTE));
  assert.equal(readFileSync(join(backup, "files", TOKEN), "utf8"), "sign-in-v2-renewed");
  assert.equal(JSON.parse(readFileSync(join(backup, "manifest.json"), "utf8")).takenAt, T0 + 2 * MINUTE);

  cliDeletesSignIn();
  snapshotLarkSignIn(root, "brief", at(T0 + 3 * MINUTE));
  assert.equal(readFileSync(join(backup, "files", TOKEN), "utf8"), "sign-in-v2-renewed");
});

test("reads the renewals lark-cli logged, nanosecond times and all", () => {
  agent("brief");
  logRenewals("brief", [
    [T0 + 58_000, 429],
    [T0 + 59_047, 429],
    [T0 - DAY + 28_000, 200],
  ]);
  writeFileSync(
    join(agentLarkConfigHome(root, "brief"), "logs", "auth-2026-11-10.log"),
    `${readFileSync(join(agentLarkConfigHome(root, "brief"), "logs", "auth-2026-11-10.log"), "utf8")}[lark-cli] auth-response: time=2026-11-10T14:01:00Z path=/open-apis/authen/v1/user_info status=200 cmdline=x\n`,
  );
  assert.deepEqual(loggedRenewals(root, "brief"), [
    { at: T0 - DAY + 28_000, status: 200 },
    { at: T0 + 58_000, status: 429 },
    { at: T0 + 59_047, status: 429 },
  ]);
});

test("a sign-in lark-cli deleted over two 429s is put back whole, with its owner and modes", () => {
  agent("brief");
  workingKeyring();
  snapshotLarkSignIn(root, "brief", at(T0));
  cliDeletesSignIn();
  put("dpop_key_v1_tat-abc.enc", "bot-key-record-rotated-since");
  logRenewals("brief", [
    [T0 + 58_000, 429],
    [T0 + 59_047, 429],
  ]);

  assert.equal(restoreLarkSignIn(root, "brief", at(T0 + MINUTE)), true);
  assert.equal(readFileSync(join(keyring, TOKEN), "utf8"), "sign-in-v1");
  assert.equal(readFileSync(join(keyring, KEY_RECORD), "utf8"), "key-record-v1");
  assert.equal(readFileSync(join(keyring, KEY_FILE), "utf8"), "private-key-v1");
  assert.equal(statSync(join(keyring, TOKEN)).mode & 0o777, 0o600);
  // What still existed is left as it is now, not rolled back.
  assert.equal(readFileSync(join(keyring, "dpop_key_v1_tat-abc.enc"), "utf8"), "bot-key-record-rotated-since");
  assert.deepEqual(
    statSync(join(keyring, "keysigner/software-file")).isDirectory() &&
      !existsSync(join(keyring, "keysigner/software-file", ".agent-os-restore")),
    true,
  );
});

test("no restore unless every renewal since the copy was refused with 429", () => {
  const cases: Array<[name: string, entries: Array<[number, number]>]> = [
    ["nothing logged: the sign-in went some other way", []],
    ["a 200 since the copy: the copy holds a spent refresh token", [[T0 + 30_000, 200], [T0 + 58_000, 429], [T0 + 59_000, 429]]],
    ["Lark rejected the sign-in itself", [[T0 + 58_000, 400]]],
    ["only 429s from before the copy", [[T0 - MINUTE, 429], [T0 - MINUTE + 500, 429]]],
  ];
  for (const [name, entries] of cases) {
    rmSync(join(root, "agents"), { recursive: true, force: true });
    rmSync(larkDataRoot(root), { recursive: true, force: true });
    agent("brief");
    workingKeyring();
    snapshotLarkSignIn(root, "brief", at(T0));
    cliDeletesSignIn();
    logRenewals("brief", entries);
    assert.equal(restoreLarkSignIn(root, "brief", at(T0 + 2 * MINUTE)), false, name);
    assert.equal(existsSync(join(keyring, TOKEN)), false, name);
  }
});

test("a copy older than Lark's 7 days is not put back, and a newer sign-in is never overwritten", () => {
  agent("brief");
  workingKeyring(T0 - 8 * DAY);
  snapshotLarkSignIn(root, "brief", at(T0 - MINUTE));
  cliDeletesSignIn();
  logRenewals("brief", [[T0 + 58_000, 429], [T0 + 59_000, 429]]);
  assert.equal(restoreLarkSignIn(root, "brief", at(T0 + 2 * MINUTE)), false);

  workingKeyring();
  snapshotLarkSignIn(root, "brief", at(T0));
  put(TOKEN, "signed-in-again-by-hand");
  assert.equal(restoreLarkSignIn(root, "brief", at(T0 + 2 * MINUTE)), false);
  assert.equal(readFileSync(join(keyring, TOKEN), "utf8"), "signed-in-again-by-hand");
});

/** Another agent's keyring on the same volume, with a sign-in of its own. */
function otherStore(): string {
  const other = join(larkDataRoot(root), "stores", "agent-victim", "lark-cli");
  mkdirSync(join(other, "keysigner"), { recursive: true });
  writeFileSync(join(other, "master.key"), "VICTIM-MASTER-KEY");
  writeFileSync(join(other, TOKEN), "VICTIM-SIGN-IN");
  writeFileSync(join(other, "keysigner", "victim.json"), "VICTIM-PRIVATE-KEY");
  return other;
}

test("a link a command left in the keyring is never followed into another agent's keyring", () => {
  agent("brief");
  workingKeyring();
  const other = otherStore();
  symlinkSync(join(other, "master.key"), join(keyring, "stolen-master.key"));
  symlinkSync(join(other, "keysigner"), join(keyring, "stolen-keysigner"));
  snapshotLarkSignIn(root, "brief", at(T0));
  const copied = JSON.parse(readFileSync(join(backup, "manifest.json"), "utf8")).files.map((file: { path: string }) => file.path);
  assert.equal(copied.includes(TOKEN), true);
  assert.equal(copied.some((path: string) => path.startsWith("stolen")), false, "links are left out of the copy");

  // The whole keyring folder swapped for a link to the other one: no copy at
  // all, and lark-cli's sign-in reads as "no keyring here".
  rmSync(backup, { recursive: true, force: true });
  rmSync(keyring, { recursive: true, force: true });
  symlinkSync(other, keyring);
  snapshotLarkSignIn(root, "brief", at(T0 + MINUTE));
  assert.equal(existsSync(backup), false);
  assert.equal(signInTokenPresent(root, "brief", listedSignIn(root, "brief")!), null);
});

test("the restore writes nothing through a link, in the keyring or on the way into it", () => {
  agent("brief");
  workingKeyring();
  snapshotLarkSignIn(root, "brief", at(T0));
  cliDeletesSignIn();
  const outside = join(root, "outside");
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, "keychain"), "UNTOUCHED");
  // Where lark-cli deleted the key's record, a link to a file this server can write.
  symlinkSync(join(outside, "keychain"), join(keyring, KEY_RECORD));
  // And the key's folder swapped for a link to a folder of this server's.
  rmSync(join(keyring, "keysigner"), { recursive: true, force: true });
  symlinkSync(outside, join(keyring, "keysigner"));
  logRenewals("brief", [[T0 + 58_000, 429], [T0 + 59_000, 429]]);

  assert.equal(restoreLarkSignIn(root, "brief", at(T0 + MINUTE)), false);
  assert.equal(readFileSync(join(outside, "keychain"), "utf8"), "UNTOUCHED");
  assert.equal(existsSync(join(keyring, TOKEN)), false, "no sign-in is put back without its key");
  assert.equal(existsSync(join(outside, "software-file")), false, "nothing made through the folder link");
  assert.equal(lstatSync(join(keyring, KEY_RECORD)).isSymbolicLink(), true, "a link stays a link: nothing is put over it");
});

test("with a link where one of its keys goes, the sign-in is not put back", () => {
  agent("brief");
  workingKeyring();
  snapshotLarkSignIn(root, "brief", at(T0));
  cliDeletesSignIn();
  symlinkSync(join(root, "nowhere"), join(keyring, KEY_RECORD));
  logRenewals("brief", [[T0 + 58_000, 429], [T0 + 59_000, 429]]);
  assert.equal(restoreLarkSignIn(root, "brief", at(T0 + MINUTE)), false);
  assert.equal(existsSync(join(keyring, TOKEN)), false);
  assert.equal(readFileSync(join(keyring, KEY_FILE), "utf8"), "private-key-v1", "the files that could go back did");
});

test("the server reads lark-cli's config and logs without following a link", () => {
  agent("brief");
  const home = agentLarkConfigHome(root, "brief");
  const elsewhere = join(root, "elsewhere-config.json");
  writeFileSync(elsewhere, JSON.stringify({ apps: [{ appId: "cli_victim", users: [{ userOpenId: "ou_victim" }] }] }));
  rmSync(join(home, "config.json"));
  symlinkSync(elsewhere, join(home, "config.json"));
  assert.equal(listedSignIn(root, "brief"), null);

  const logs = join(root, "elsewhere-logs");
  mkdirSync(logs, { recursive: true });
  writeFileSync(join(logs, "auth-2026-11-10.log"), `time=${new Date(T0).toISOString()} path=/oauth/v3/token status=429\n`);
  symlinkSync(logs, join(home, "logs"));
  assert.deepEqual(loggedRenewals(root, "brief"), []);
});

test("after a command: put back, the agent is told to run it again, and nobody is told it ended", async () => {
  agent("brief");
  workingKeyring();
  const sent: LarkSignInEnded[] = [];
  const deps = {
    now: () => T0,
    readStatus: async () => ({ status: "ready", available: true, openId: USER }),
    deliver: async (ended: LarkSignInEnded) => {
      sent.push(ended);
      return true;
    },
  };
  await checkLarkSignIn(root, "brief", deps);
  assert.ok(existsSync(join(backup, "manifest.json")), "the hourly check keeps a copy too");

  cliDeletesSignIn();
  logRenewals("brief", [[T0 + 58_000, 429], [T0 + 59_047, 429]]);
  const note = noteLarkSignInAfterCommand(root, "brief", { ...deps, now: () => T0 + MINUTE });
  assert.equal(note, signInRestoredNote({ appId: APP, userOpenId: USER, userName: "Wei" }));
  assert.match(note ?? "", /Agent OS has put it back.*run the same command again/);
  assert.ok(existsSync(join(keyring, TOKEN)));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(sent, []);
  assert.equal(JSON.parse(readFileSync(larkSignInWatchFile(root, "brief"), "utf8")).state, "signed_in");
});

test("a sign-in that ended for real is reported, and its copy does not outlive it", async () => {
  agent("brief");
  workingKeyring();
  const sent: LarkSignInEnded[] = [];
  const deps = {
    now: () => T0,
    readStatus: async () => ({ status: "ready", available: true, openId: USER }),
    deliver: async (ended: LarkSignInEnded) => {
      sent.push(ended);
      return true;
    },
  };
  await checkLarkSignIn(root, "brief", deps);
  cliDeletesSignIn();
  logRenewals("brief", [[T0 + 58_000, 400]]);
  assert.match(noteLarkSignInAfterCommand(root, "brief", { ...deps, now: () => T0 + MINUTE }) ?? "", /has ended/);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(sent.length, 1);
  assert.equal(existsSync(backup), false);
});

test("the hourly check puts back a sign-in a background process lost", async () => {
  agent("brief");
  workingKeyring();
  const ready = { status: "ready", available: true, openId: USER };
  const missing = { status: "missing", available: false, openId: USER, message: "User identity: missing (no token in keychain)" };
  const sent: LarkSignInEnded[] = [];
  const deliver = async (ended: LarkSignInEnded) => {
    sent.push(ended);
    return true;
  };
  await checkLarkSignIn(root, "brief", { now: () => T0, readStatus: async () => ready, deliver });
  cliDeletesSignIn();
  logRenewals("brief", [[T0 + 58_000, 429], [T0 + 59_047, 429]]);
  await sweepLarkSignIns(root, { now: () => T0 + 30 * MINUTE, readStatus: async () => missing, deliver });
  assert.ok(existsSync(join(keyring, TOKEN)));
  assert.deepEqual(sent, []);
});

test("signing out drops the copy once nobody on the store has the person signed in", () => {
  agent("brief");
  agent("helper");
  workingKeyring();
  snapshotLarkSignIn(root, "brief", at(T0));

  agent("brief", false);
  dropUnlistedLarkSignInBackup(root, "brief");
  assert.ok(existsSync(backup), "the other agent on the store still lists the person");

  agent("helper", false);
  assert.equal(noteLarkSignInAfterCommand(root, "helper", at(T0)), null);
  assert.equal(existsSync(backup), false);
});

test("the sweep clears copies nobody stands behind, and records of agents that are gone", async () => {
  agent("brief");
  workingKeyring();
  const ready = { status: "ready", available: true, openId: USER };
  await checkLarkSignIn(root, "brief", { now: () => T0, readStatus: async () => ready });
  assert.ok(existsSync(larkSignInWatchFile(root, "brief")));
  mkdirSync(`${backup}.123.tmp/files`, { recursive: true });

  // Disconnect from the control plane: `auth logout` ran outside any command hook.
  agent("brief", false);
  cliDeletesSignIn();
  sweepLarkSignInBackups(root, at(T0 + MINUTE));
  assert.equal(existsSync(backup), false);
  assert.equal(existsSync(`${backup}.123.tmp`), false);

  // The agent's folder is deleted without going through removeAgentLarkStore.
  rmSync(join(root, "agents", "brief"), { recursive: true, force: true });
  await sweepLarkSignIns(root, { now: () => T0 + 2 * MINUTE, readStatus: async () => ready });
  assert.equal(existsSync(larkSignInWatchFile(root, "brief")), false);
});

test("a copy past Lark's 7 days is swept even while the person is still listed", () => {
  agent("brief");
  workingKeyring(T0 - 8 * DAY);
  snapshotLarkSignIn(root, "brief", at(T0 - MINUTE));
  sweepLarkSignInBackups(root, at(T0));
  assert.equal(existsSync(backup), false);
});

test("deleting the agent removes its record, and the copy with the last agent on the store", async () => {
  agent("brief");
  agent("helper");
  workingKeyring();
  const ready = { status: "ready", available: true, openId: USER };
  await checkLarkSignIn(root, "brief", { now: () => T0, readStatus: async () => ready });

  removeAgentLarkStore(root, "brief");
  assert.equal(existsSync(larkSignInWatchFile(root, "brief")), false);
  assert.ok(existsSync(backup), "helper still uses the store");
  removeAgentLarkStore(root, "helper");
  assert.equal(existsSync(backup), false);
  assert.equal(existsSync(storeDir), false);
});
