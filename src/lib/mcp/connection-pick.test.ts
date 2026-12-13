import assert from "node:assert/strict";
import { test } from "node:test";

import { pickMcpConnectionRow } from "./connection-pick";

// Guards the per-agent MCP resolution chain (docs/plans/per-agent-auth.md,
// MCP lane) shared by the token mint and the per-agent status list. Two cases
// carry the weight: a CLONE without its own row resolves to nothing, and so
// does a request that names nobody, or names someone without a connection of
// their own. Neither may reach another person's account
// (docs/security/connection-fallback.md).

const agentRow = { id: "row-agent", agent_id: "agent-1", owner_user_id: null };
const otherAgentRow = { id: "row-other-agent", agent_id: "agent-2", owner_user_id: null };
const memberRow = { id: "row-member", agent_id: null, owner_user_id: "member-1" };
const ownerRow = { id: "row-computer-owner", agent_id: null, owner_user_id: "computer-owner" };
const sharedRow = { id: "row-shared", agent_id: null, owner_user_id: null };

test("the agent's own row wins over every fallback", () => {
  const picked = pickMcpConnectionRow([memberRow, sharedRow, agentRow], { agentId: "agent-1", ownerUserId: "member-1" });
  assert.equal(picked?.id, "row-agent");
});

test("a clone without its own row resolves to nothing", () => {
  const picked = pickMcpConnectionRow([memberRow, sharedRow, otherAgentRow], {
    agentId: "agent-1",
    agentIsClone: true,
    ownerUserId: "member-1",
  });
  assert.equal(picked, null);
});

test("a clone WITH its own row uses it", () => {
  const picked = pickMcpConnectionRow([memberRow, agentRow], { agentId: "agent-1", agentIsClone: true, ownerUserId: "member-1" });
  assert.equal(picked?.id, "row-agent");
});

test("the person behind the request falls back to their own legacy row", () => {
  const picked = pickMcpConnectionRow([sharedRow, ownerRow, memberRow, otherAgentRow], { agentId: "agent-1", ownerUserId: "member-1" });
  assert.equal(picked?.id, "row-member");
});

test("someone with no connection of their own gets nobody else's", () => {
  // The computer owner connected the server first, and a row with no owner
  // was everyone's: neither answers for member-9 any more.
  assert.equal(pickMcpConnectionRow([sharedRow, ownerRow, otherAgentRow], { agentId: "agent-1", ownerUserId: "member-9" }), null);
});

test("a request that names nobody gets no one's account", () => {
  // A chat-channel turn, a visitor, another product's conversation.
  assert.equal(pickMcpConnectionRow([sharedRow, ownerRow, memberRow], { agentId: "agent-1" }), null);
  assert.equal(pickMcpConnectionRow([sharedRow, ownerRow, memberRow], {}), null);
  assert.equal(pickMcpConnectionRow([agentRow], { agentId: "agent-1" })?.id, "row-agent", "its own connection still works");
});

test("another agent's row is never a fallback", () => {
  assert.equal(pickMcpConnectionRow([otherAgentRow], { agentId: "agent-1", ownerUserId: "member-9" }), null);
  assert.equal(pickMcpConnectionRow([otherAgentRow], { ownerUserId: "member-9" }), null);
});
