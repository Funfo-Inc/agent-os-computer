import assert from "node:assert/strict";
import { test } from "node:test";

import {
  agentManagerSlug,
  legacyAgentManagerSlug,
  projectManagerSlug,
} from "@/lib/mastra/agent-slugs";
import {
  DEFAULT_ADMIN_SLUG,
  DEFAULT_LEADER_SLUG,
  LEGACY_SHARED_PROJECT_MANAGER_SLUG,
} from "@/lib/mastra/default-agents";

import {
  AGENT_GRANT_ROLES,
  DEFAULT_AGENT_GRANT_ROLE,
  canChangeAgentModelSync,
  canEditAgentSync,
  canManageAgentAccessSync,
  canManageAgentSync,
  canTransferAgentOwnershipSync,
  isAgentGrantRole,
  isModelOnlyAgentPatch,
  isUndeletableAgentSlug,
} from "./edit-access";

// The core loophole this rule closes: a private agent owned by another member
// is read-only for everyone else — workspace admins included. Admins keep the
// delete path, not ownership transfer or private access management.
test("private agent owned by someone else is not editable, even by admins", () => {
  const agent = { id: "a1", owner_user_id: "alice", run_visibility: "private" };
  assert.equal(canEditAgentSync(agent, "bob", undefined, "member"), false);
  assert.equal(canEditAgentSync(agent, "bob", undefined, "admin"), false);
  assert.equal(canEditAgentSync(agent, "bob", undefined, "owner"), false);
});

// The edit rule's one carve-out: the model of a member's private agent is an
// agent computer setting (which account pays, which model answers), so an
// owner/admin may change it — and nothing else on that agent.
test("admins may change any agent's model, members only the agents they can edit", () => {
  const theirs = { id: "a1", owner_user_id: "alice", run_visibility: "private" };
  assert.equal(canChangeAgentModelSync(theirs, "bob", undefined, "admin"), true);
  assert.equal(canChangeAgentModelSync(theirs, "bob", undefined, "owner"), true);
  assert.equal(canChangeAgentModelSync(theirs, "bob", undefined, "member"), false);
  assert.equal(canChangeAgentModelSync(theirs, "bob", new Set(["a1"]), "member"), true, "editor grant");
  assert.equal(canChangeAgentModelSync(theirs, "alice", undefined, "member"), true, "owner");
  const shared = { id: "a2", owner_user_id: "alice", run_visibility: "public" };
  assert.equal(canChangeAgentModelSync(shared, "bob", undefined, "member"), false);
});

test("only a request that changes nothing but the model clears the carve-out", () => {
  assert.equal(isModelOnlyAgentPatch({ slug: "lark-1", model: "codex/gpt-5.6-terra" }, "lark-1"), true);
  assert.equal(isModelOnlyAgentPatch({ model: "codex/gpt-5.6-terra", changeMessage: "subscription" }, "lark-1"), true);
  assert.equal(isModelOnlyAgentPatch({ slug: "other", model: "codex/gpt-5.6-terra" }, "lark-1"), false);
  assert.equal(isModelOnlyAgentPatch({ model: "codex/gpt-5.6-terra", instructions: "x" }, "lark-1"), false);
  assert.equal(isModelOnlyAgentPatch({ model: "codex/gpt-5.6-terra", tool_names: [] }, "lark-1"), false);
  assert.equal(isModelOnlyAgentPatch({ model: "codex/gpt-5.6-terra", editor: { kind: "user" } }, "lark-1"), false);
  assert.equal(isModelOnlyAgentPatch({ model: " " }, "lark-1"), false);
  assert.equal(isModelOnlyAgentPatch({ slug: "lark-1" }, "lark-1"), false);
  assert.equal(isModelOnlyAgentPatch(null, "lark-1"), false);
  assert.equal(isModelOnlyAgentPatch([{ model: "codex/gpt-5.6-terra" }], "lark-1"), false);
});

test("the owner may always edit, whatever their tenant role", () => {
  const agent = { id: "a1", owner_user_id: "alice", run_visibility: "private" };
  assert.equal(canEditAgentSync(agent, "alice", undefined, "member"), true);
  assert.equal(
    canEditAgentSync({ ...agent, run_visibility: "public" }, "alice", undefined, "member"),
    true,
  );
});

// The set passed here is the EDITOR grants, not every agent_members row —
// `loadCallerEditorGrants` filters role = 'editor'. Sharing an agent so a
// teammate can chat with it hands out a 'runner' grant, which never reaches
// this set, so it can't turn into edit access.
test("an 'editor' collaborator may edit a private agent", () => {
  const agent = { id: "a1", owner_user_id: "alice", run_visibility: "private" };
  assert.equal(canEditAgentSync(agent, "bob", new Set(["a1"]), "member"), true);
  assert.equal(canEditAgentSync(agent, "bob", new Set(["other"]), "member"), false);
  // A run-only grantee is simply absent from the set.
  assert.equal(canEditAgentSync(agent, "bob", new Set(), "member"), false);
});

test("grant roles: 'runner' is the default, and only the two are valid", () => {
  assert.equal(DEFAULT_AGENT_GRANT_ROLE, "runner");
  assert.deepEqual([...AGENT_GRANT_ROLES], ["runner", "editor"]);
  assert.equal(isAgentGrantRole("runner"), true);
  assert.equal(isAgentGrantRole("editor"), true);
  assert.equal(isAgentGrantRole("owner"), false);
  assert.equal(isAgentGrantRole(undefined), false);
  assert.equal(isAgentGrantRole(null), false);
});

// Seeded workspace agents (Leader, workers, specialists) are stamped to a
// human but stay public/admins — those remain manageable by workspace admins.
test("workspace-shared agents stay editable by agent computer owners/admins", () => {
  const shared = { id: "a1", owner_user_id: "alice", run_visibility: "public" };
  assert.equal(canEditAgentSync(shared, "bob", undefined, "admin"), true);
  assert.equal(canEditAgentSync(shared, "bob", undefined, "owner"), true);
  assert.equal(canEditAgentSync(shared, "bob", undefined, "member"), false);
  const adminTier = { ...shared, run_visibility: "admins" };
  assert.equal(canEditAgentSync(adminTier, "bob", undefined, "admin"), true);
  assert.equal(canEditAgentSync(adminTier, "bob", undefined, "member"), false);
});

test("missing visibility defaults to public (admin-editable, member-locked)", () => {
  const agent = { id: "a1", owner_user_id: "alice", run_visibility: null };
  assert.equal(canEditAgentSync(agent, "bob", undefined, "admin"), true);
  assert.equal(canEditAgentSync(agent, "bob", undefined, "member"), false);
});

test("ownerless rows (pre-backfill) fall back to the admin rule", () => {
  const agent = { id: "a1", owner_user_id: null, run_visibility: "public" };
  assert.equal(canEditAgentSync(agent, "bob", undefined, "admin"), true);
  assert.equal(canEditAgentSync(agent, "bob", undefined, "member"), false);
});

test("canManageAgentSync is owner-or-admin (the delete rule)", () => {
  const agent = { owner_user_id: "alice", run_visibility: "private" };
  assert.equal(canManageAgentSync(agent, "alice", "member"), true);
  assert.equal(canManageAgentSync(agent, "bob", "admin"), true);
  assert.equal(canManageAgentSync(agent, "bob", "owner"), true);
  assert.equal(canManageAgentSync(agent, "bob", "member"), false);
});

test("only the current agent owner may transfer ownership, for every visibility", () => {
  for (const run_visibility of ["private", "public", "admins", null]) {
    const agent = { owner_user_id: "alice", run_visibility };
    assert.equal(canTransferAgentOwnershipSync(agent, "alice"), true);
    assert.equal(canTransferAgentOwnershipSync(agent, "bob"), false);
  }
});

test("collaboration and tenant administration never confer ownership transfer", () => {
  for (const run_visibility of ["private", "public", "admins", null]) {
    const agent = { id: "shared-agent", owner_user_id: "alice", run_visibility };
    for (const callerRole of ["member", "admin", "owner"] as const) {
      // An editor may change configuration, but cannot give the agent away.
      assert.equal(canEditAgentSync(agent, "bob", new Set([agent.id]), callerRole), true);
      assert.equal(canTransferAgentOwnershipSync(agent, "bob"), false);
    }
  }
});

test("ownership transfer fails closed for missing owners and empty callers", () => {
  for (const owner_user_id of [undefined, null, ""]) {
    assert.equal(canTransferAgentOwnershipSync({ owner_user_id }, "bob"), false);
    assert.equal(canTransferAgentOwnershipSync({ owner_user_id }, ""), false);
  }
});

test("the outgoing owner loses transfer permission after a hand-off", () => {
  const agent = { owner_user_id: "alice" };
  assert.equal(canTransferAgentOwnershipSync(agent, "alice"), true);
  agent.owner_user_id = "bob";
  assert.equal(canTransferAgentOwnershipSync(agent, "alice"), false);
  assert.equal(canTransferAgentOwnershipSync(agent, "bob"), true);
});

// Access management (visibility, cloneable, the grant list and each grant's
// role) follows the edit rule, not the delete rule: an admin who may
// not silently rewrite a member's private agent may not silently re-share it
// either — that path let an admin holding a 'runner' grant promote themself to
// 'editor' with nobody told.
test("canManageAgentAccessSync refuses admins on another member's private agent", () => {
  const agent = { owner_user_id: "alice", run_visibility: "private" };
  assert.equal(canManageAgentAccessSync(agent, "alice", "member"), true);
  assert.equal(canManageAgentAccessSync(agent, "bob", "member"), false);
  assert.equal(canManageAgentAccessSync(agent, "bob", "admin"), false);
  assert.equal(canManageAgentAccessSync(agent, "bob", "owner"), false);
});

test("canManageAgentAccessSync keeps admins on workspace-shared agents", () => {
  const shared = { owner_user_id: "alice", run_visibility: "public" };
  assert.equal(canManageAgentAccessSync(shared, "bob", "admin"), true);
  assert.equal(canManageAgentAccessSync(shared, "bob", "owner"), true);
  assert.equal(canManageAgentAccessSync(shared, "bob", "member"), false);
  assert.equal(canManageAgentAccessSync({ ...shared, run_visibility: "admins" }, "bob", "admin"), true);
  // Missing visibility reads as public, as everywhere else.
  assert.equal(canManageAgentAccessSync({ ...shared, run_visibility: null }, "bob", "admin"), true);
});

test("canManageAgentAccessSync: an ownerless private agent admits nobody", () => {
  const orphan = { owner_user_id: null, run_visibility: "private" };
  assert.equal(canManageAgentAccessSync(orphan, "bob", "admin"), false);
  assert.equal(canTransferAgentOwnershipSync(orphan, "bob"), false);
});

// The two rules agree wherever the edit rule would (owner / admin on shared /
// member elsewhere); they part only on editor grants, which confer edit but
// never access management — an editor who could grant 'editor' could give the
// agent away.
test("access management is the edit rule minus editor grants", () => {
  const cases = [
    { owner_user_id: "alice", run_visibility: "private" },
    { owner_user_id: "alice", run_visibility: "public" },
    { owner_user_id: "alice", run_visibility: "admins" },
    { owner_user_id: null, run_visibility: "private" },
    { owner_user_id: null, run_visibility: null },
  ];
  for (const agent of cases) {
    for (const user of ["alice", "bob"]) {
      for (const role of ["owner", "admin", "member"] as const) {
        assert.equal(
          canManageAgentAccessSync(agent, user, role),
          canEditAgentSync(agent, user, undefined, role),
          `${JSON.stringify(agent)} ${user}/${role}`,
        );
      }
    }
  }
});

// The delete exemption is orthogonal to the rule above: these agents are seeded
// once and never re-seeded, so nobody may delete them — the owner and workspace
// admins that `canManageAgentSync` clears included.

test("the 管理者 is undeletable on both seeding eras", () => {
  assert.equal(isUndeletableAgentSlug(DEFAULT_ADMIN_SLUG), true);
  assert.equal(isUndeletableAgentSlug(DEFAULT_LEADER_SLUG), true);
  // Owner-agnostic: the admin agent is stamped to a human, usually the
  // workspace owner, and is exempt whoever that turns out to be.
  assert.equal(isUndeletableAgentSlug(DEFAULT_ADMIN_SLUG, "alice"), true);
});

test("a member's Agent Manager / Project Manager pair is undeletable", () => {
  const alice = "0f11a15c-0000-4000-8000-000000000000";
  assert.equal(isUndeletableAgentSlug(agentManagerSlug(alice), alice), true);
  assert.equal(isUndeletableAgentSlug(legacyAgentManagerSlug(alice), alice), true);
  assert.equal(isUndeletableAgentSlug(projectManagerSlug(alice), alice), true);
  // Another member's pair is equally exempt: the row's owner decides the
  // match, not whoever is asking — so an admin browsing the fleet can't delete
  // a teammate's pair either.
  const bob = "c639fcc9-0000-4000-8000-000000000000";
  assert.equal(isUndeletableAgentSlug(agentManagerSlug(bob), bob), true);
});

test("ordinary agents stay deletable", () => {
  const alice = "0f11a15c-0000-4000-8000-000000000000";
  assert.equal(isUndeletableAgentSlug("zengin", alice), false);
  assert.equal(isUndeletableAgentSlug(`zengin-${alice.slice(0, 8)}`, alice), false);
  assert.equal(isUndeletableAgentSlug("administrator-assistant", alice), false);
  // The retired workspace-wide Project Manager carries no user hash — the
  // backfill still needs to be able to retire it.
  assert.equal(isUndeletableAgentSlug(LEGACY_SHARED_PROJECT_MANAGER_SLUG), false);
});
