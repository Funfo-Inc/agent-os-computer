import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { ScopedFilesystem } from "./scoped-filesystem.js";
import type { WorkspaceScope } from "./workspace-scope.js";

// An agent folder shared by Alice and Bob, with a group conversation c1 that
// both have asked something in.
const root = mkdtempSync(join(tmpdir(), "scoped-fs-"));
const agentRoot = join(root, "agents", "helper");
const files: Record<string, string> = {
  "users/alice/workspace/dm/alice.txt": "alice's own",
  "users/alice/workspace/c1/from-alice.txt": "group file",
  "users/bob/workspace/dm/bob.txt": "bob's own",
  "users/bob/workspace/c1/from-bob.txt": "group file",
  "skills/report/SKILL.md": "shared skill",
};
for (const [rel, body] of Object.entries(files)) {
  mkdirSync(join(agentRoot, rel, ".."), { recursive: true });
  writeFileSync(join(agentRoot, rel), body);
}
symlinkSync(join(agentRoot, "users/bob/workspace/dm/bob.txt"), join(agentRoot, "users/alice/workspace/dm/link.txt"));
after(() => rmSync(root, { recursive: true, force: true }));

function fs(scope: WorkspaceScope | null) {
  return new ScopedFilesystem(
    { id: "fs", basePath: agentRoot, contained: true },
    { root, agentSlug: "helper", record: async () => undefined },
    scope,
  );
}
const read = async (f: ScopedFilesystem, rel: string) => String(await f.readFile(rel, { encoding: "utf-8" }));
const names = async (f: ScopedFilesystem, rel: string, recursive = false) =>
  (await f.readdir(rel, { recursive })).map((entry) => entry.name).sort();

test("a person reads and lists only their own folder", async () => {
  const alice = fs({ kind: "person", key: "p-alice", person: "alice" });
  assert.equal(await read(alice, "users/alice/workspace/dm/alice.txt"), "alice's own");
  assert.equal(await read(alice, "skills/report/SKILL.md"), "shared skill");
  await assert.rejects(read(alice, "users/bob/workspace/dm/bob.txt"), /not part of this conversation/);
  await assert.rejects(alice.stat("users/bob/workspace/dm/bob.txt"), /not part of this conversation/);
  assert.equal(await alice.exists("users/bob/workspace/dm/bob.txt"), false);
  await assert.rejects(alice.writeFile("users/bob/workspace/dm/x.txt", "x"), /not part of this conversation/);
  // A link Alice's folder holds can't carry a read into Bob's.
  await assert.rejects(read(alice, "users/alice/workspace/dm/link.txt"), /not part of this conversation/);
  assert.deepEqual(await names(alice, "users"), ["alice"]);
  assert.deepEqual(await names(alice, "users/bob"), []);
  const everything = await names(alice, ".", true);
  assert.ok(everything.some((name) => name.endsWith("alice.txt")));
  assert.ok(!everything.some((name) => name.includes("bob")), everything.join(", "));
});

test("a group conversation sees its own files from everyone, and nothing personal", async () => {
  const group = fs({ kind: "conversation", key: "c-c1", person: "alice", conversation: "c1" });
  assert.equal(await read(group, "users/bob/workspace/c1/from-bob.txt"), "group file");
  await assert.rejects(read(group, "users/alice/workspace/dm/alice.txt"), /not part of this conversation/);
  assert.deepEqual(await names(group, "users"), ["alice", "bob"]);
  assert.deepEqual(await names(group, "users/alice/workspace"), ["c1"]);
  const everything = await names(group, "users", true);
  assert.ok(!everything.some((name) => name.includes("dm")), everything.join(", "));
});

test("no identity sees nothing under users/; no scope behaves as before", async () => {
  assert.deepEqual(await names(fs({ kind: "none", key: "none" }), "users"), []);
  assert.equal(await read(fs(null), "users/bob/workspace/dm/bob.txt"), "bob's own");
});

test("the folders leading to a visible one can be looked at, never emptied or copied", async () => {
  const alice = fs({ kind: "person", key: "p-alice", person: "alice" });
  assert.equal(await alice.exists("users"), true);
  assert.equal((await alice.stat("users")).type, "directory");
  await assert.rejects(alice.rmdir("users", { recursive: true }), /not part of this conversation/);
  await assert.rejects(alice.copyFile("users", "copy-of-users", { recursive: true }), /not part of this conversation/);
  // Bob's files are untouched, and none were copied over.
  assert.equal(await read(fs(null), "users/bob/workspace/dm/bob.txt"), "bob's own");
  assert.ok(!(await names(fs(null), ".", true)).some((name) => name.startsWith("copy-of-users/bob")));
  // Writing into a new conversation folder works; the parents are made for it.
  const group = fs({ kind: "conversation", key: "c-c9", person: "alice", conversation: "c9" });
  await group.writeFile("users/alice/workspace/c9/out.txt", "new");
  assert.equal(await read(group, "users/alice/workspace/c9/out.txt"), "new");
});
