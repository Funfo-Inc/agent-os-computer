import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { closeSync, writeSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, readdir, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  AgentConfigLinkError,
  agentOwnFolder,
  agentOwnFolderOfConfigHome,
  createAgentFileSync,
  ensurePlainFolderSync,
  isAgentConfigFileSync,
  listAgentFolderSync,
  lstatAgentEntrySync,
  openNewAgentFileSync,
  PIN_HOLD_MAX,
  PinHoldFullError,
  pinnedFoldersHeld,
  pinPlainFolderSync,
  readAgentConfigFileSync,
  readAgentFileBytesSync,
  releasePinnedFoldersForTests,
  removeAgentConfigFileSync,
  removeAgentConfigPath,
  writeAgentConfigFile,
  writeAgentConfigFileSync,
} from "./agent-config-file.js";

async function computer() {
  const root = await mkdtemp(join(tmpdir(), "agent-config-file-"));
  const keychain = join(root, "config", "runtime-secrets.enc.json");
  await mkdir(join(root, "config"), { recursive: true });
  await writeFile(keychain, "KEYCHAIN");
  const base = agentOwnFolder(root, "cody");
  await mkdir(base, { recursive: true });
  return { root, keychain, base, home: join(base, ".config", "codex") };
}

test("a credential lands as a private file in folders made private", async () => {
  const { base, home } = await computer();
  await writeAgentConfigFile(base, join(home, "auth.json"), "TOKEN");
  assert.equal(await readFile(join(home, "auth.json"), "utf8"), "TOKEN");
  assert.equal((await stat(join(home, "auth.json"))).mode & 0o777, 0o600);
  assert.equal((await stat(home)).mode & 0o777, 0o700);
  await writeAgentConfigFile(base, join(home, "auth.json"), "NEWER");
  assert.equal(await readFile(join(home, "auth.json"), "utf8"), "NEWER");
});

test("a link planted where the file goes is replaced, not written through", async () => {
  const { base, home, keychain } = await computer();
  await mkdir(home, { recursive: true });
  await symlink(keychain, join(home, "auth.json"));
  await writeAgentConfigFile(base, join(home, "auth.json"), "TOKEN");
  assert.equal(await readFile(keychain, "utf8"), "KEYCHAIN");
  assert.equal((await lstat(join(home, "auth.json"))).isSymbolicLink(), false);
  assert.equal(await readFile(join(home, "auth.json"), "utf8"), "TOKEN");
});

test("a link planted as a folder on the way is refused", async () => {
  const { root, base, home } = await computer();
  await symlink(join(root, "config"), join(base, ".config"));
  await assert.rejects(writeAgentConfigFile(base, join(home, "runtime-secrets.enc.json"), "TOKEN"), AgentConfigLinkError);
  await mkdir(join(root, "config", "codex"), { recursive: true });
  await assert.rejects(writeAgentConfigFile(base, join(home, "auth.json"), "TOKEN"), AgentConfigLinkError);
  await assert.rejects(stat(join(root, "config", "codex", "auth.json")));
});

test("clearing never deletes through a link", async () => {
  const { root, base, home, keychain } = await computer();
  await symlink(join(root, "config"), join(base, ".config"));
  // `.config/codex` would resolve to <root>/config/codex; make it exist to be sure.
  await mkdir(join(root, "config", "codex"), { recursive: true });
  await removeAgentConfigPath(agentOwnFolderOfConfigHome(home), home);
  assert.equal(await readFile(keychain, "utf8"), "KEYCHAIN");
  assert.ok((await stat(join(root, "config", "codex"))).isDirectory());
});

test("clearing a real folder, or a link in the last place, works", async () => {
  const { root, base, home } = await computer();
  await writeAgentConfigFile(base, join(home, "token"), "T");
  await removeAgentConfigPath(base, home);
  await assert.rejects(lstat(home));

  await mkdir(join(base, ".config"), { recursive: true });
  await symlink(join(root, "config"), home);
  await removeAgentConfigPath(base, home);
  await assert.rejects(lstat(home));
  assert.ok((await stat(join(root, "config"))).isDirectory(), "the link's target survived");
});

test("a whole folder goes, links inside it as links", async () => {
  const { root, base, home, keychain } = await computer();
  await writeAgentConfigFile(base, join(home, "sessions", "a", "b", "log.json"), "{}");
  await writeAgentConfigFile(base, join(home, "auth.json"), "TOKEN");
  await symlink(join(root, "config"), join(home, "sessions", "a", "to-config"));
  await symlink(keychain, join(home, "sessions", "to-keychain"));
  await removeAgentConfigPath(base, home);
  await assert.rejects(lstat(home));
  assert.equal(await readFile(keychain, "utf8"), "KEYCHAIN");
});

test("reading back a file never reads a link's target", async () => {
  const { root, base, home, keychain } = await computer();
  assert.equal(readAgentConfigFileSync(base, join(home, "gitconfig")), null);
  writeAgentConfigFileSync(base, join(home, "gitconfig"), "[user]\n");
  assert.equal(readAgentConfigFileSync(base, join(home, "gitconfig")), "[user]\n");

  await symlink(keychain, join(home, "linked"));
  assert.equal(readAgentConfigFileSync(base, join(home, "linked")), null);
  // A folder, and a file in a folder reached through a link, are not files of the agent's.
  assert.equal(readAgentConfigFileSync(base, home), null);
  await symlink(join(root, "config"), join(base, ".config", "elsewhere"));
  assert.equal(readAgentConfigFileSync(base, join(base, ".config", "elsewhere", "runtime-secrets.enc.json")), null);
});

test("removing one file removes a link as a link, and nothing through a linked folder", async () => {
  const { root, base, home, keychain } = await computer();
  ensurePlainFolderSync(base, home);
  await symlink(keychain, join(home, "token"));
  removeAgentConfigFileSync(base, join(home, "token"));
  await assert.rejects(lstat(join(home, "token")));
  assert.equal(await readFile(keychain, "utf8"), "KEYCHAIN");
  removeAgentConfigFileSync(base, join(home, "token")); // already gone: nothing happens

  await symlink(join(root, "config"), join(base, ".config", "elsewhere"));
  removeAgentConfigFileSync(base, join(base, ".config", "elsewhere", "runtime-secrets.enc.json"));
  assert.equal(await readFile(keychain, "utf8"), "KEYCHAIN");
});

test("nothing is written or made outside the agent's own folder", async () => {
  const { root, base } = await computer();
  assert.throws(() => writeAgentConfigFileSync(base, join(root, "config", "x"), "T"), /outside/);
  assert.throws(() => ensurePlainFolderSync(base, join(root, "agents", "ada")), /outside/);
  await removeAgentConfigPath(base, join(root, "config"));
  assert.ok((await stat(join(root, "config"))).isDirectory());
});

test("a file can be handed to the owner of the folder it is for", async () => {
  const { base, home } = await computer();
  // Only root may give a file away; as anyone else the write still succeeds.
  const { uid, gid } = await stat(base);
  writeAgentConfigFileSync(base, join(home, "token"), "TOKEN", 0o600, { uid, gid });
  assert.equal(await readFile(join(home, "token"), "utf8"), "TOKEN");
  assert.equal((await stat(join(home, "token"))).uid, uid);
});

test("reading back stops at the size a config file can have, however the file grows", async () => {
  const { base, home } = await computer();
  await mkdir(home, { recursive: true });
  const limit = 1024 * 1024;
  await writeFile(join(home, "gitconfig"), "a".repeat(limit));
  assert.equal(readAgentConfigFileSync(base, join(home, "gitconfig"))?.length, limit);
  await writeFile(join(home, "gitconfig"), "a".repeat(limit + 1));
  assert.equal(readAgentConfigFileSync(base, join(home, "gitconfig")), null);
});

test("a sign-in file is one only as a real file in real folders", async () => {
  const { base, home, keychain } = await computer();
  await mkdir(home, { recursive: true });
  assert.equal(isAgentConfigFileSync(base, join(home, "auth.json")), false);
  await writeFile(join(home, "auth.json"), "TOKEN");
  assert.equal(isAgentConfigFileSync(base, join(home, "auth.json")), true);
  // A link under its name says nothing about the file it points at.
  await symlink(keychain, join(home, "other.json"));
  assert.equal(isAgentConfigFileSync(base, join(home, "other.json")), false);
  assert.equal(isAgentConfigFileSync(base, home), false, "a folder is not a file");
  // Nor does a file reached through a linked folder count.
  await symlink(join(base, "..", "..", "config"), join(base, ".config", "linked"));
  assert.equal(isAgentConfigFileSync(base, join(base, ".config", "linked", "runtime-secrets.enc.json")), false);
});

test("a folder is pinned as the number stat prints for it, and never through a link", async () => {
  const { root, base } = await computer();
  const dir = join(base, "users", "alice", "workspace", "grp-42");
  assert.equal(pinPlainFolderSync(base, dir, false), null, "missing, and not made");
  const pinned = pinPlainFolderSync(base, dir, true);
  assert.equal(pinned?.path, dir);
  // What the sandbox compares it with (command-sandbox.ts `pinnedCommand`).
  const format = process.platform === "linux" ? ["-c", "%d:%i"] : ["-f", "%d:%i"];
  assert.equal(pinned?.id, execFileSync("stat", [...format, dir], { encoding: "utf8" }).trim());
  assert.equal(pinPlainFolderSync(base, dir, false)?.id, pinned?.id);

  // The folder replaced by a link to the Keychain's folder: not that folder, whoever asks.
  const linked = join(base, "users", "alice", "workspace", "grp-43");
  await symlink(join(root, "config"), linked);
  assert.equal(pinPlainFolderSync(base, linked, false), null);
  assert.throws(() => pinPlainFolderSync(base, linked, true), AgentConfigLinkError);
  // And a link on the way to it.
  await symlink(join(root, "config"), join(base, "users", "bob"));
  assert.equal(pinPlainFolderSync(base, join(base, "users", "bob", "workspace"), false), null);
  assert.throws(() => pinPlainFolderSync(base, join(base, "users", "bob", "workspace"), true), AgentConfigLinkError);
  assert.deepEqual(await readdir(join(root, "config")), ["runtime-secrets.enc.json"], "nothing was made through the link");
});

test("clearing removes the credential even when something beside it cannot be removed", { skip: process.platform !== "linux" }, async () => {
  const { base, home } = await computer();
  await mkdir(home, { recursive: true });
  await writeFile(join(home, "auth.json"), "TOKEN");
  // A chain deeper than the walk goes, left beside the token to make the clear give up.
  let deep = join(home, "a");
  for (let level = 0; level < 140; level += 1) deep = join(deep, "d");
  await mkdir(deep, { recursive: true });
  // A name that is not valid text.
  execFileSync("sh", ["-c", `touch "$1/$(printf 'bad\\377name')"`, "sh", home]);
  await assert.rejects(removeAgentConfigPath(base, home), /nested too deep/);
  assert.deepEqual(await readdir(home), ["a"], "the token and the oddly named file are gone; only the deep chain is left");
});

test("a pinned folder's number does not go to the next folder made in its place", { skip: process.platform !== "linux" }, async () => {
  const { base } = await computer();
  const dir = join(base, "users", "alice", "workspace", "grp-42");
  const first = pinPlainFolderSync(base, dir, true);
  // Deleted and made again at once: the freed number would be the first one handed out.
  execFileSync("sh", ["-c", 'rmdir "$1" && mkdir "$1"', "sh", dir]);
  const second = pinPlainFolderSync(base, dir, false);
  assert.ok(first && second);
  assert.notEqual(second.id, first.id);
});

test("every pin holds its own folder: a second command pinning the same path keeps the first one's hold", { skip: process.platform !== "linux" }, async () => {
  releasePinnedFoldersForTests();
  const { base } = await computer();
  const dir = join(base, "users", "alice", "workspace", "grp-42");
  const first = pinPlainFolderSync(base, dir, true);
  pinPlainFolderSync(base, dir, false);
  assert.equal(pinnedFoldersHeld(), 2);
  // The first command's folder, deleted and made again before it bound: its number is still held.
  execFileSync("sh", ["-c", 'rmdir "$1" && mkdir "$1"', "sh", dir]);
  const third = pinPlainFolderSync(base, dir, false);
  assert.ok(first && third);
  assert.notEqual(third.id, first.id);
  releasePinnedFoldersForTests();
});

test("past the most pins held at once, a pin refuses instead of handing out a number nothing holds", { skip: process.platform !== "linux" }, async () => {
  releasePinnedFoldersForTests();
  const { base } = await computer();
  const dir = join(base, "users", "alice");
  try {
    for (let i = 0; i < PIN_HOLD_MAX; i += 1) pinPlainFolderSync(base, dir, true);
    assert.throws(() => pinPlainFolderSync(base, dir, false), PinHoldFullError);
  } finally {
    releasePinnedFoldersForTests();
  }
  assert.ok(pinPlainFolderSync(base, dir, false));
  releasePinnedFoldersForTests();
});

test("a folder the agent made read-only is still emptied: the credential in it does not outlive a sign-out", {
  // Root ignores a folder's mode; the server is not root on every computer.
  skip: process.platform !== "linux" || process.getuid?.() === 0,
}, async () => {
  const { base, home } = await computer();
  await mkdir(join(home, "sessions"), { recursive: true });
  await writeFile(join(home, "sessions", "auth.json"), "TOKEN");
  execFileSync("chmod", ["555", join(home, "sessions"), home]);
  await removeAgentConfigPath(base, home);
  assert.equal(await stat(home).catch(() => null), null);
});

test("a folder is listed from itself: through a link there is nothing to list", async () => {
  const { root, base } = await computer();
  await mkdir(join(base, "skills", "xlsx"), { recursive: true });
  assert.deepEqual(listAgentFolderSync(base, join(base, "skills")), ["xlsx"]);
  assert.equal(listAgentFolderSync(base, join(base, "missing")), null);
  await symlink(root, join(base, "linked"));
  assert.equal(listAgentFolderSync(base, join(base, "linked")), null);
});

test("bytes are read as they are, and never through a link, from a device, or past the limit", async () => {
  const { base, home, keychain } = await computer();
  await mkdir(home, { recursive: true });
  await writeFile(join(home, "master.key"), Buffer.from([0, 1, 2, 255]));
  assert.deepEqual(readAgentFileBytesSync(base, join(home, "master.key")), Buffer.from([0, 1, 2, 255]));
  await symlink(keychain, join(home, "linked.key"));
  assert.equal(readAgentFileBytesSync(base, join(home, "linked.key")), null);
  await writeFile(join(home, "big"), Buffer.alloc(65));
  assert.equal(readAgentFileBytesSync(base, join(home, "big"), 64), null);
  assert.equal(readAgentFileBytesSync(base, join(home, "big"), 65)?.length, 65);
  await symlink("/dev/zero", join(home, "zero"));
  assert.equal(readAgentFileBytesSync(base, join(home, "zero")), null);
  assert.equal(lstatAgentEntrySync(base, join(home, "linked.key"))?.isSymbolicLink(), true);
  assert.equal(lstatAgentEntrySync(base, join(home, "missing")), null);
});

test("a new file is put only where nothing is: never over a file, never through a link", async () => {
  const { base, home, keychain } = await computer();
  assert.equal(createAgentFileSync(base, join(home, "a", "token.enc"), "NEW", { mode: 0o640 }), true);
  assert.equal(await readFile(join(home, "a", "token.enc"), "utf8"), "NEW");
  assert.equal((await stat(join(home, "a", "token.enc"))).mode & 0o777, 0o640);
  assert.equal(createAgentFileSync(base, join(home, "a", "token.enc"), "OTHER"), false);
  assert.equal(await readFile(join(home, "a", "token.enc"), "utf8"), "NEW");
  await symlink(keychain, join(home, "a", "linked.enc"));
  assert.equal(createAgentFileSync(base, join(home, "a", "linked.enc"), "OTHER"), false);
  assert.equal(await readFile(keychain, "utf8"), "KEYCHAIN");
  await symlink(join(keychain, ".."), join(home, "b"));
  assert.throws(() => createAgentFileSync(base, join(home, "b", "x.enc"), "OTHER"), AgentConfigLinkError);
  assert.deepEqual((await readdir(join(home, "a"))).sort(), ["linked.enc", "token.enc"], "no temp file is left behind");
});

test("a file opened new replaces a link instead of writing through it", async () => {
  const { base, home, keychain } = await computer();
  await mkdir(join(home, "run"), { recursive: true });
  await symlink(keychain, join(home, "run", "lark-login.log"));
  const fd = openNewAgentFileSync(base, join(home, "run", "lark-login.log"));
  try {
    writeSync(fd, "lark-cli output");
  } finally {
    closeSync(fd);
  }
  assert.equal(await readFile(keychain, "utf8"), "KEYCHAIN");
  assert.equal((await lstat(join(home, "run", "lark-login.log"))).isSymbolicLink(), false);
  assert.equal(await readFile(join(home, "run", "lark-login.log"), "utf8"), "lark-cli output");
});
