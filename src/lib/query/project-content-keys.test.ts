import assert from "node:assert/strict";
import { test } from "node:test";

import { projectsKeys } from "./keys";
import { agentFinishedBetween, isProjectContentKey } from "./project-content-keys";

const P = "proj-1";

test("content keys match for the project; discussion and other projects do not", () => {
  for (const key of [
    projectsKeys.page(P, "notes/today.md"),
    projectsKeys.tree(P),
    projectsKeys.assets(P),
    projectsKeys.dbTables(P),
    projectsKeys.dbTable(P, "t1"),
    projectsKeys.dbRows(P, "t1", 2),
    projectsKeys.graph(P, true),
    projectsKeys.search(P, "q"),
    projectsKeys.detail(P),
    projectsKeys.members(P),
    projectsKeys.mentionables(P),
  ]) {
    assert.equal(isProjectContentKey(key, P), true, JSON.stringify(key));
  }
  for (const key of [
    projectsKeys.anchorMessages(P, "table", "t1"),
    projectsKeys.topics(P),
    projectsKeys.members("other-project"),
    projectsKeys.mentionables("other-project"),
    projectsKeys.list("ws"),
    projectsKeys.page("other-project", "x.md"),
  ]) {
    assert.equal(isProjectContentKey(key, P), false, JSON.stringify(key));
  }
});

test("an agent finishing is a new agent message or a pending run gone", () => {
  const idle = { newestAgentMessageId: "m1", pendingCount: 0 };
  assert.equal(agentFinishedBetween(null, idle), false, "first observation never refreshes");
  assert.equal(agentFinishedBetween(idle, idle), false, "nothing changed");
  assert.equal(agentFinishedBetween(idle, { newestAgentMessageId: "m2", pendingCount: 0 }), true);
  assert.equal(
    agentFinishedBetween({ newestAgentMessageId: "m1", pendingCount: 1 }, idle),
    true,
    "a pending run disappeared",
  );
  assert.equal(
    agentFinishedBetween(idle, { newestAgentMessageId: "m1", pendingCount: 1 }),
    false,
    "a run starting is not a finish",
  );
  assert.equal(
    agentFinishedBetween({ newestAgentMessageId: null, pendingCount: 0 }, { newestAgentMessageId: null, pendingCount: 0 }),
    false,
    "no agent messages at all",
  );
});
