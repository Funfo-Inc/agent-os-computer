import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

// `connection-scope` is marked `server-only`, which throws on import under
// `node --test`. Stub the guard the way the repo's other server-module tests
// do (see inbox/run-interrupted.test.ts), then pull the module in dynamically.
const require = createRequire(import.meta.url);
const serverOnlyPath = require.resolve("server-only");
require.cache[serverOnlyPath] = {
  id: serverOnlyPath,
  filename: serverOnlyPath,
  loaded: true,
  exports: {},
  children: [],
  paths: [],
} as unknown as NodeModule;

async function load(): Promise<typeof import("./connection-scope")> {
  return await import("./connection-scope");
}

test("website sign-ins are the agent owner's alone", async () => {
  const { canAccessAgentSignIns } = await load();
  assert.equal(canAccessAgentSignIns({ owner_user_id: "alice" }, "alice"), true);
  // Another member — whatever their agent computer role — never sees them.
  assert.equal(canAccessAgentSignIns({ owner_user_id: "alice" }, "bob"), false);
});

test("no one reaches an ownerless agent's sign-ins or a deleted agent's leftovers", async () => {
  // These used to fall to agent computer owners/admins; now there is no
  // role exception left to fall to.
  const { canAccessAgentSignIns } = await load();
  assert.equal(canAccessAgentSignIns({ owner_user_id: null }, "owner-user"), false);
  assert.equal(canAccessAgentSignIns(null, "owner-user"), false);
});

test("private connections stay owner-only for every tenant role", async () => {
  const { canManageAgentConnection } = await load();
  for (const role of ["owner", "admin", "member"]) {
    assert.equal(canManageAgentConnection(role, { owner_user_id: "alice", run_visibility: "private" }, "bob"), false);
    assert.equal(canManageAgentConnection(role, { owner_user_id: "alice", run_visibility: "private" }, "alice"), true);
    assert.equal(canManageAgentConnection(role, { owner_user_id: null, run_visibility: "private" }, "bob"), false);
  }
});

test("admins still manage explicitly shared agents' connections", async () => {
  const { canManageAgentConnection } = await load();
  for (const run_visibility of ["public", "admins"]) {
    assert.equal(canManageAgentConnection("admin", { owner_user_id: "alice", run_visibility }, "bob"), true);
    assert.equal(canManageAgentConnection("member", { owner_user_id: "alice", run_visibility }, "bob"), false);
  }
});

test("a private agent's connection status reaches its owner and the people it is shared with", async () => {
  const { canViewAgentConnections } = await load();
  const agent = { id: "agent-1", owner_user_id: "alice", run_visibility: "private" };
  assert.equal(canViewAgentConnections(agent, "alice", new Set()), true);
  // An agent_members grant (runner or editor) is explicit sharing.
  assert.equal(canViewAgentConnections(agent, "bob", new Set(["agent-1"])), true);
  // A grant on some other agent opens nothing here.
  assert.equal(canViewAgentConnections(agent, "bob", new Set(["agent-2"])), false);
  assert.equal(canViewAgentConnections(agent, "bob", new Set()), false);
  assert.equal(
    canViewAgentConnections({ ...agent, owner_user_id: null }, "bob", new Set()),
    false,
  );
});

test("seeing a shared agent's connections never needs a grant", async () => {
  const { canViewAgentConnections } = await load();
  for (const run_visibility of ["public", "admins", null]) {
    assert.equal(
      canViewAgentConnections({ id: "agent-1", owner_user_id: "alice", run_visibility }, "bob", new Set()),
      true,
    );
  }
});

test("seeing connections never grants managing them", async () => {
  // A grantee sees a private agent's status, but signing it in or out stays
  // with the owner for every tenant role.
  const { canManageAgentConnection, canViewAgentConnections } = await load();
  const agent = { id: "agent-1", owner_user_id: "alice", run_visibility: "private" };
  assert.equal(canViewAgentConnections(agent, "bob", new Set(["agent-1"])), true);
  for (const role of ["owner", "admin", "member"]) {
    assert.equal(canManageAgentConnection(role, agent, "bob"), false);
  }
});
