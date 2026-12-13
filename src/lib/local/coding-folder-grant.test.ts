import assert from "node:assert/strict";
import test from "node:test";

import {
  codingRunKey,
  codingRunKeyMatches,
  isWorktreeName,
  readCodingGrant,
  signCodingGrant,
  type CodingGrant,
} from "@/lib/local/coding-folder-grant";

const grant: CodingGrant = {
  tenantId: "11111111-1111-4111-8111-111111111111",
  agentSlug: "claude-code-cody",
  userId: "22222222-2222-4222-8222-222222222222",
  folder: "/Users/me/Dev/site",
  exp: 2_000,
};

test("a pass says what was signed, and only with the secret it was signed with", () => {
  const token = signCodingGrant(grant, "secret");
  assert.deepEqual(readCodingGrant(token, "secret", 1_000), { grant, expired: false });
  // The app was restarted: a new secret, and the old pass is nobody's.
  assert.equal(readCodingGrant(token, "another secret", 1_000), null);
});

test("a pass carries the chat it was asked in, and a chat id that is not one is dropped", () => {
  const chat = "33333333-3333-4333-8333-333333333333";
  const withChat = { ...grant, threadId: chat };
  assert.deepEqual(readCodingGrant(signCodingGrant(withChat, "secret"), "secret", 1_000), { grant: withChat, expired: false });
  const odd = signCodingGrant({ ...grant, threadId: "../../etc" }, "secret");
  assert.deepEqual(readCodingGrant(odd, "secret", 1_000), { grant, expired: false });
});

test("a pass somebody changed is refused", () => {
  const [version, payload, signature] = signCodingGrant(grant, "secret").split(".");
  const other = Buffer.from(JSON.stringify({ ...grant, folder: "/Users/someone" })).toString("base64url");
  assert.equal(readCodingGrant(`${version}.${other}.${signature}`, "secret", 1_000), null);
  assert.equal(readCodingGrant(`v2.${payload}.${signature}`, "secret", 1_000), null);
  assert.equal(readCodingGrant(`${version}.${payload}`, "secret", 1_000), null);
  assert.equal(readCodingGrant(`${version}.${payload}.${signature}.more`, "secret", 1_000), null);
  assert.equal(readCodingGrant("", "secret", 1_000), null);
});

test("a pass past its time still reads, marked expired: a started run is followed to its end", () => {
  const token = signCodingGrant(grant, "secret");
  assert.equal(readCodingGrant(token, "secret", 2_000)?.expired, true);
  assert.equal(readCodingGrant(token, "secret", 1_999)?.expired, false);
});

test("a signed pass with a field missing is refused", () => {
  const { folder: _folder, ...rest } = grant;
  assert.equal(readCodingGrant(signCodingGrant(rest as CodingGrant, "secret"), "secret", 1_000), null);
});

test("a run is read only with the key made for it, by the pass it was started with", () => {
  const key = codingRunKey("run-1", grant, "secret");
  assert.equal(codingRunKeyMatches(key, "run-1", grant, "secret"), true);
  assert.equal(codingRunKeyMatches(key, "run-2", grant, "secret"), false);
  // Another agent's pass, or the same agent's pass for another folder.
  assert.equal(codingRunKeyMatches(key, "run-1", { ...grant, agentSlug: "codex-ada" }, "secret"), false);
  assert.equal(codingRunKeyMatches(key, "run-1", { ...grant, folder: "/Users/me/Dev/other" }, "secret"), false);
  assert.equal(codingRunKeyMatches(key, "run-1", grant, "another secret"), false);
  assert.equal(codingRunKeyMatches("", "run-1", grant, "secret"), false);
});

test("a pass may name one worktree of its folder, by name only", () => {
  const withTree = { ...grant, worktree: "site-feature" };
  assert.deepEqual(readCodingGrant(signCodingGrant(withTree, "secret"), "secret", 1_000), { grant: withTree, expired: false });
  // A worktree that is not a name never becomes the folder instead: the pass is refused.
  for (const worktree of ["../site-feature", "/Users/me/Dev/site-feature", "a/b", ".", "..", ".hidden", "-x", "", "a b", 7]) {
    assert.equal(readCodingGrant(signCodingGrant({ ...grant, worktree } as unknown as CodingGrant, "secret"), "secret", 1_000), null, String(worktree));
  }
  assert.ok(isWorktreeName("acme-app-mac-size-copy"));
  assert.ok(isWorktreeName("a"));
  assert.ok(!isWorktreeName("a".repeat(101)));
  assert.ok(!isWorktreeName("日本語"));
  assert.ok(!isWorktreeName(undefined));
});

test("a run started in a worktree is read only with that worktree's pass", () => {
  const run = "44444444-4444-4444-8444-444444444444";
  const inTree = { ...grant, worktree: "site-feature" };
  const key = codingRunKey(run, inTree, "secret");
  assert.ok(codingRunKeyMatches(key, run, inTree, "secret"));
  assert.ok(!codingRunKeyMatches(key, run, grant, "secret"), "not with the folder's pass");
  assert.ok(!codingRunKeyMatches(key, run, { ...grant, worktree: "site-other" }, "secret"), "not with another worktree's");
  // A pass with no worktree keeps the key it always had.
  assert.equal(codingRunKey(run, grant, "secret"), codingRunKey(run, { agentSlug: grant.agentSlug, folder: grant.folder }, "secret"));
});
