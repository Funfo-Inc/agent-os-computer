import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  RUNNABLE_TASK_STATUSES,
  TASK_STATUSES,
  closesTaskForPerson,
  normalizeTaskStatus,
} from "./status";

describe("normalizeTaskStatus", () => {
  it("passes the three-state values through", () => {
    for (const status of TASK_STATUSES) {
      assert.equal(normalizeTaskStatus(status), status);
    }
  });

  it("maps the legacy five-state spellings onto the model", () => {
    // `todo` was the active column (scheduled tickets fired from it), so it
    // must stay runnable; `blocked` promised "don't work on this", so it
    // lands in the paused column.
    assert.equal(normalizeTaskStatus("todo"), "in_progress");
    assert.equal(normalizeTaskStatus("blocked"), "backlog");
  });

  it("returns null for anything unrecognized so callers pick the default", () => {
    assert.equal(normalizeTaskStatus("open"), null);
    assert.equal(normalizeTaskStatus(""), null);
    assert.equal(normalizeTaskStatus(undefined), null);
    assert.equal(normalizeTaskStatus(42), null);
  });
});

describe("RUNNABLE_TASK_STATUSES", () => {
  it("keeps legacy todo runnable until the migration lands, and never done/backlog", () => {
    assert.ok(RUNNABLE_TASK_STATUSES.includes("in_progress"));
    assert.ok(RUNNABLE_TASK_STATUSES.includes("todo"));
    assert.ok(!RUNNABLE_TASK_STATUSES.includes("backlog"));
    assert.ok(!RUNNABLE_TASK_STATUSES.includes("blocked"));
    assert.ok(!RUNNABLE_TASK_STATUSES.includes("done"));
  });
});

describe("closesTaskForPerson", () => {
  it("is true only when a person's task steps into done", () => {
    assert.equal(closesTaskForPerson({ fromStatus: "in_progress", toStatus: "done", assigneeType: "user" }), true);
    assert.equal(closesTaskForPerson({ fromStatus: "backlog", toStatus: "done", assigneeType: "user" }), true);
  });

  it("is false for an agent's task, a task already done, or any other status", () => {
    // An agent's task reports its own runs.
    assert.equal(closesTaskForPerson({ fromStatus: "in_progress", toStatus: "done", assigneeType: "agent" }), false);
    // Saving a done task again is not news.
    assert.equal(closesTaskForPerson({ fromStatus: "done", toStatus: "done", assigneeType: "user" }), false);
    assert.equal(closesTaskForPerson({ fromStatus: "done", toStatus: "in_progress", assigneeType: "user" }), false);
    assert.equal(closesTaskForPerson({ fromStatus: "backlog", toStatus: undefined, assigneeType: "user" }), false);
  });
});
