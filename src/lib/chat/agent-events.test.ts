import assert from "node:assert/strict";
import { test } from "node:test";

import { AGENT_SAVED_EVENT, isAgentMutatingTool, notifyAgentSaved } from "./agent-events";

test("the tools that change an agent or a skill count as a save", () => {
  // `/create-skill` saves with skill_upsert, then attaches with self_update.
  // A script added with skill_file_edit changes what the skill list shows too.
  for (const tool of ["skill_upsert", "skill_file_edit", "self_update", "agent_update", "agent_create", "agent_share"]) {
    assert.equal(isAgentMutatingTool(tool), true, tool);
  }
});

test("tools that only read, or change something else, do not", () => {
  for (const tool of ["self_capabilities", "skill_library_list", "skill_history", "skill_file_read", "agent_get", "agent_list", "agent_run", "mastra_workspace_write_file"]) {
    assert.equal(isAgentMutatingTool(tool), false, tool);
  }
});

test("notifyAgentSaved dispatches the event the roster and the skill list listen for", () => {
  const scope = globalThis as { window?: unknown };
  const before = scope.window;
  const target = new EventTarget();
  let heard = 0;
  target.addEventListener(AGENT_SAVED_EVENT, () => { heard += 1; });
  try {
    delete scope.window;
    assert.doesNotThrow(() => notifyAgentSaved(), "no window: a server render stays quiet");
    scope.window = target;
    notifyAgentSaved();
    assert.equal(heard, 1);
    assert.equal(AGENT_SAVED_EVENT, "agent-os:agent-saved", "the name every save path in the app dispatches");
  } finally {
    if (before === undefined) delete scope.window;
    else scope.window = before;
  }
});
