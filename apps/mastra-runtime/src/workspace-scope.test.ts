import assert from "node:assert/strict";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { AgentConfigLinkError } from "./agent-config-file.js";
import {
  channelPageFolder,
  scopeAllowsPath,
  scopeUserDirs,
  scopeUserFolders,
  workspaceScopeFor,
} from "./workspace-scope.js";

const rc = (values: Record<string, unknown>) => ({ get: (key: string) => values[key] });

test("one-to-one surfaces scope to the person", () => {
  for (const values of [
    { user_email: "alice@x.co", caller_email: "alice@x.co", session_id: "s1", trigger_kind: "chat" },
    { user_email: "alice@x.co", session_id: "t1", trigger_kind: "schedule" },
    { channel: { platform: "lark", userId: "ou_1", channelId: "ou_1", isDM: true } },
  ]) {
    assert.equal(workspaceScopeFor(rc(values)).kind, "person", JSON.stringify(values));
  }
  assert.deepEqual(workspaceScopeFor(rc({ user_email: "alice@x.co", session_id: "s1" })), {
    kind: "person", key: "p-alice_x.co", person: "alice_x.co",
  });
});

test("several people in one conversation scope to that conversation", () => {
  // A viewer's turn in someone else's shared web thread.
  assert.deepEqual(
    workspaceScopeFor(rc({ user_email: "owner@x.co", caller_email: "bob@x.co", session_id: "s1", trigger_kind: "chat" })),
    { kind: "conversation", key: "c-s1--owner_x.co", person: "owner_x.co", conversation: "s1" },
  );
  for (const trigger of ["feed_channel", "project_topic", "project_artifact"]) {
    assert.equal(workspaceScopeFor(rc({ user_email: "a@x.co", session_id: "g1", trigger_kind: trigger })).kind, "conversation");
  }
  assert.deepEqual(
    workspaceScopeFor(rc({ channel: { platform: "lark", userId: "ou_1", channelId: "oc_g", isDM: false } })),
    { kind: "conversation", key: "c-oc_g--lark-ou_1", person: "lark-ou_1", conversation: "oc_g" },
  );
});

test("a dispatched child keeps its parent's conversation", () => {
  assert.deepEqual(
    workspaceScopeFor(rc({ user_email: "a@x.co", session_id: "child-thread", workspace_conversation: "g1" })),
    { kind: "conversation", key: "c-g1--a_x.co", person: "a_x.co", conversation: "g1" },
  );
});

test("no identity, or a group turn without a conversation id, sees nothing personal", () => {
  assert.equal(workspaceScopeFor(rc({})).kind, "none");
  assert.equal(workspaceScopeFor(undefined).kind, "none");
  assert.equal(workspaceScopeFor(rc({ user_email: "a@x.co", trigger_kind: "feed_channel" })).kind, "none");
});

const agentRoot = mkdtempSync(join(tmpdir(), "scope-"));
mkdirSync(join(agentRoot, "users", "alice", "workspace", "c1"), { recursive: true });
mkdirSync(join(agentRoot, "users", "bob", "workspace", "c2"), { recursive: true });
after(() => rmSync(agentRoot, { recursive: true, force: true }));

const person = { kind: "person", key: "p-alice", person: "alice" } as const;
const conversation = { kind: "conversation", key: "c-c1", person: "carol", conversation: "c1" } as const;
const none = { kind: "none", key: "none" } as const;
const allows = (scope: Parameters<typeof scopeAllowsPath>[0], rel: string, ancestor = false) =>
  scopeAllowsPath(scope, agentRoot, rel, { ancestor });

test("a person sees all of their own folder and nobody else's", () => {
  assert.ok(allows(person, "users/alice/workspace/c1/a.txt"));
  assert.ok(allows(person, "users/alice/notes.txt"));
  assert.ok(!allows(person, "users/bob/workspace/c2/b.txt"));
  assert.ok(!allows(person, "users"));
  assert.ok(allows(person, "users", true));
});

test("a conversation sees its own folder in anyone's workspace, nothing else personal", () => {
  assert.ok(allows(conversation, "users/alice/workspace/c1/a.txt"));
  assert.ok(allows(conversation, "users/zed/workspace/c1/new.txt"));
  assert.ok(!allows(conversation, "users/alice/workspace/other/a.txt"));
  assert.ok(!allows(conversation, "users/alice/notes.txt"));
  // Listing leads only into people who have a folder for this conversation.
  assert.ok(allows(conversation, "users/alice", true));
  assert.ok(allows(conversation, "users/alice/workspace", true));
  assert.ok(!allows(conversation, "users/bob", true));
  assert.ok(!allows(conversation, "users/alice", false));
});

test("outside users/ is the agent's shared area; HOME dirs are per scope", () => {
  for (const scope of [person, conversation, none]) {
    assert.ok(allows(scope, "skills/report/SKILL.md"));
    assert.ok(allows(scope, ".config/lark/config.json"));
  }
  assert.ok(allows(person, ".home/p-alice/.cache/x"));
  assert.ok(!allows(person, ".home/c-c1/x"));
  assert.ok(!allows(none, "users/alice/workspace/c1/a.txt"));
});

test("the dirs a sandbox binds back: a person's folder, or every folder of the conversation", () => {
  assert.deepEqual(scopeUserDirs(person, agentRoot), [join(agentRoot, "users", "alice")]);
  // Carol has never written here: her folder for c1 is created so she can.
  assert.deepEqual(scopeUserDirs(conversation, agentRoot).sort(), [
    join(agentRoot, "users", "alice", "workspace", "c1"),
    join(agentRoot, "users", "carol", "workspace", "c1"),
  ]);
  assert.deepEqual(scopeUserDirs(none, agentRoot), []);
});

test("two people in one group get separate workspaces, each with their own folder", () => {
  const alice = workspaceScopeFor(rc({ user_email: "alice@x.co", session_id: "g1", trigger_kind: "feed_channel" }));
  const bob = workspaceScopeFor(rc({ user_email: "bob@x.co", session_id: "g1", trigger_kind: "feed_channel" }));
  assert.notEqual(alice.key, bob.key);
  assert.ok(scopeUserDirs(bob, agentRoot).includes(join(agentRoot, "users", "bob_x.co", "workspace", "g1")));
});

test("a channel turn's long-answer pages go where that turn may read", () => {
  const dm = rc({ channel: { platform: "lark", userId: "ou_1", channelId: "ou_1", isDM: true } });
  assert.equal(channelPageFolder(dm), "users/lark-ou_1/workspace/pages/");
  const group = rc({ channel: { platform: "slack", userId: "U1", channelId: "C9", isDM: false } });
  assert.equal(channelPageFolder(group), "users/slack-U1/workspace/C9/pages/");
  for (const values of [
    { channel: { platform: "lark", userId: "ou_1", channelId: "ou_1", isDM: true } },
    { channel: { platform: "slack", userId: "U1", channelId: "C9", isDM: false } },
  ]) {
    const folder = channelPageFolder(rc(values))!;
    assert.equal(scopeAllowsPath(workspaceScopeFor(rc(values)), "/nonexistent", `${folder}answer.html`, { ancestor: false }), true);
  }
  assert.equal(channelPageFolder(rc({})), null);
});

test("a link is never one of the folders a sandbox binds back", () => {
  const root = mkdtempSync(join(tmpdir(), "scope-links-"));
  try {
    const own = join(root, "agents", "alpha");
    const outside = join(root, "config");
    mkdirSync(outside, { recursive: true });
    mkdirSync(join(own, "users", "alice", "workspace"), { recursive: true });
    mkdirSync(join(own, "users", "carol", "workspace", "g9"), { recursive: true });
    // Alice's own commands can write her folder: a link where the group's folder goes.
    symlinkSync(outside, join(own, "users", "alice", "workspace", "g9"));
    // Dave's whole workspace folder is a link, with a folder for the group behind it.
    mkdirSync(join(outside, "g9"));
    mkdirSync(join(own, "users", "dave"), { recursive: true });
    symlinkSync(outside, join(own, "users", "dave", "workspace"));

    const bob = { kind: "conversation" as const, key: "c-g9--bob", person: "bob", conversation: "g9" };
    const folders = scopeUserFolders(bob, own);
    assert.deepEqual(folders.map((folder) => folder.path).sort(), [
      join(own, "users", "bob", "workspace", "g9"),
      join(own, "users", "carol", "workspace", "g9"),
    ]);
    // Each says which folder it is, for the sandbox to check what it was given.
    for (const folder of folders) {
      const stat = lstatSync(folder.path, { bigint: true });
      assert.equal(folder.id, `${stat.dev}:${stat.ino}`);
    }

    // Alice's own turn in that group: her folder for it is the link, so there is none to give her.
    const alice = { kind: "conversation" as const, key: "c-g9--alice", person: "alice", conversation: "g9" };
    assert.throws(() => scopeUserFolders(alice, own), AgentConfigLinkError);
    assert.deepEqual(readdirSync(outside), ["g9"], "nothing was made through the link");

    // In her own chat her folder is bound whole, whatever she keeps inside it.
    const alone = { kind: "person" as const, key: "p-dave", person: "dave" };
    assert.deepEqual(scopeUserDirs(alone, own), [join(own, "users", "dave")]);
    assert.deepEqual(readdirSync(outside), ["g9"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("someone's unreadable folder leaves them out of a group command, it does not stop everyone's", {
  // Root reads any folder, whatever its mode: nothing to show there.
  skip: process.getuid?.() === 0,
}, () => {
  const root = mkdtempSync(join(tmpdir(), "scope-unreadable-"));
  const own = join(root, "agents", "alpha");
  const bobsWorkspace = join(own, "users", "bob", "workspace");
  try {
    mkdirSync(join(own, "users", "alice", "workspace", "g9"), { recursive: true });
    mkdirSync(join(bobsWorkspace, "g9"), { recursive: true });
    // Bob's own command, in his own chat.
    chmodSync(bobsWorkspace, 0o000);

    const alice = { kind: "conversation" as const, key: "c-g9--alice", person: "alice", conversation: "g9" };
    assert.deepEqual(
      scopeUserFolders(alice, own).map((folder) => folder.path),
      [join(own, "users", "alice", "workspace", "g9")],
    );
    // His own group turns fail loudly: it is his folder.
    const bob = { kind: "conversation" as const, key: "c-g9--bob", person: "bob", conversation: "g9" };
    assert.throws(() => scopeUserFolders(bob, own));
  } finally {
    chmodSync(bobsWorkspace, 0o755);
    rmSync(root, { recursive: true, force: true });
  }
});
