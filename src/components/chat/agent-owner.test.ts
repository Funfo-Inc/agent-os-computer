import assert from "node:assert/strict";
import test from "node:test";

import { agentOwnerUserId } from "./agent-owner";

test("names the member who owns another member's agent", () => {
  // Another member's private agent: the roster keeps its owner, not its setup.
  assert.equal(agentOwnerUserId({ owner_user_id: "izumi", is_owner: false }), "izumi");
});

test("names nobody for the viewer's own agent", () => {
  assert.equal(agentOwnerUserId({ owner_user_id: "wei", is_owner: true }), null);
});

test("names nobody for an agent no member owns, or one missing from the roster", () => {
  assert.equal(agentOwnerUserId({ owner_user_id: null, is_owner: false }), null);
  assert.equal(agentOwnerUserId(null), null);
});
