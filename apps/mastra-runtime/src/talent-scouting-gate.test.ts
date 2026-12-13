import assert from "node:assert/strict";
import { test } from "node:test";

import { scoutsTalent } from "./agents.js";

// Who gets `talent_offer` and the scouting guidance on web turns: the agents
// that build agents. Reading the roster alone (the Project Manager assigning
// work, the Lark specialist configuring others) is not hiring.

test("an agent that can create agents scouts the Talent pool", () => {
  assert.equal(scoutsTalent(["agent_list", "agent_get", "agent_create", "agent_update"]), true);
});

test("roster readers and everyone else don't", () => {
  assert.equal(scoutsTalent(["agent_list", "agent_get", "task_create"]), false);
  assert.equal(scoutsTalent(["agent_list", "agent_get", "agent_update", "lark_auth_setup"]), false);
  assert.equal(scoutsTalent([]), false);
  assert.equal(scoutsTalent(null), false);
});
