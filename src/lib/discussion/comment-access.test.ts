import assert from "node:assert/strict";
import test from "node:test";

import { commentMutationFlags } from "./comment-access";

const NOBODY = new Set<string>();

test("your own message is yours to edit and remove", () => {
  const comment = { author_id: "alice", agent_id: null };
  assert.deepEqual(commentMutationFlags(comment, "alice", NOBODY), {
    can_edit: true,
    can_delete: true,
  });
});

test("somebody else's message is not", () => {
  const comment = { author_id: "alice", agent_id: null };
  assert.deepEqual(commentMutationFlags(comment, "bob", NOBODY), {
    can_edit: false,
    can_delete: false,
  });
});

test("a message from an agent you control is yours", () => {
  const comment = { author_id: null, agent_id: "agent-1" };
  assert.deepEqual(commentMutationFlags(comment, "alice", new Set(["agent-1"])), {
    can_edit: true,
    can_delete: true,
  });
});

test("a message from somebody else's agent is not", () => {
  const comment = { author_id: null, agent_id: "agent-1" };
  assert.deepEqual(commentMutationFlags(comment, "alice", new Set(["agent-2"])), {
    can_edit: false,
    can_delete: false,
  });
});

test("an agent row is judged by its agent, never by a stray author_id", () => {
  // Agent comments carry a null author_id; if one ever didn't, the agent still
  // decides — otherwise posting as an agent could launder edit rights.
  const comment = { author_id: "alice", agent_id: "agent-1" };
  assert.equal(commentMutationFlags(comment, "alice", NOBODY).can_delete, false);
});

test("an unattributed row belongs to nobody", () => {
  const comment = { author_id: null, agent_id: null };
  assert.deepEqual(commentMutationFlags(comment, "alice", NOBODY), {
    can_edit: false,
    can_delete: false,
  });
});
