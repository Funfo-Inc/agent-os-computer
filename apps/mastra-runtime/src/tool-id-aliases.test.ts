import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { canonicalToolId, canonicalToolIds } from "./tool-id-aliases.js";

describe("canonicalToolIds", () => {
  it("maps renamed ids and passes every other id through", () => {
    assert.equal(canonicalToolId("feed_read"), "group_read");
    assert.equal(canonicalToolId("feed_channel_create"), "group_create");
    assert.equal(canonicalToolId("agent_run"), "agent_run");
  });

  it("maps both generations of the board tools to task_assign and the chat-tab tool to task_manage", () => {
    assert.deepEqual(
      [
        "task_list",
        "task_create",
        "task_update",
        "task_comment",
        "project_task_list",
        "project_task_create",
        "project_task_update",
        "project_task_comment",
        "schedule_manage",
      ].map(canonicalToolId),
      [...Array(8).fill("task_assign"), "task_manage"],
    );
    // The new ids are terminal: nothing re-maps them (task_manage is not an old task_* id).
    for (const id of ["task_assign", "task_manage"]) assert.equal(canonicalToolId(id), id);
    // An agent that listed several of the four ends up with the one tool.
    assert.deepEqual(canonicalToolIds(["project_task_list", "task_create", "project_task_comment"]), ["task_assign"]);
  });

  // A row edited mid-rollout can hold both spellings; storing both would
  // attach the same tool twice under one key.
  it("keeps order and collapses an old id onto its new one", () => {
    assert.deepEqual(
      canonicalToolIds(["agent_run", "feed_post", "group_post", "feed_read"]),
      ["agent_run", "group_post", "group_read"],
    );
  });
});
