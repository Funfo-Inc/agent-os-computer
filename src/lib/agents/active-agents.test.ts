import assert from "node:assert/strict";
import { test } from "node:test";

import {
  mergeActiveAgents,
  runActivityStatus,
  runtimeActivityAsk,
  turnActivityStatus,
} from "./active-agents";

test("a turn the agent computer has is running; one still waiting is queued", () => {
  assert.equal(turnActivityStatus("delivered"), "running");
  assert.equal(turnActivityStatus("working"), "running");
  assert.equal(turnActivityStatus("queued"), "queued");
  assert.equal(turnActivityStatus("ready"), "queued");
  for (const done of ["done", "failed", "cancelled"]) assert.equal(turnActivityStatus(done), null);
});

test("only live run statuses become dots", () => {
  assert.equal(runActivityStatus("running"), "running");
  assert.equal(runActivityStatus("waiting_approval"), "waiting_approval");
  assert.equal(runActivityStatus("queued"), "queued");
  assert.equal(runActivityStatus("succeeded"), null);
});

test("an agent busy in several places shows its most active status", () => {
  assert.deepEqual(
    mergeActiveAgents([
      ["sales", "queued"],
      ["sales", "running"],
      ["sales", "waiting_approval"],
      ["support", "queued"],
      ["support", "waiting_approval"],
      ["lark-bot", "running"],
    ]),
    { sales: "running", support: "waiting_approval", "lark-bot": "running" },
  );
});

test("the agent computer is asked every poll only when no provider call is needed", () => {
  assert.equal(runtimeActivityAsk({ canSleep: true, autoSleepEnabled: false }), "always");
  assert.equal(runtimeActivityAsk({ canSleep: true, autoSleepEnabled: true }), "if-busy");
  assert.equal(runtimeActivityAsk({ canSleep: false, autoSleepEnabled: false }), "never");
  assert.equal(runtimeActivityAsk(null), "never");
});
