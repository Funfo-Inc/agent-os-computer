import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createDispatchProgress,
  dispatchProgressSchema,
  MAX_DISPATCH_STEPS,
} from "./dispatch-progress.js";

test("dispatch activity saves visible tool identities, errors and timing, never arguments", () => {
  let now = 1_000;
  const log = createDispatchProgress(() => now);
  log.onChunk({
    type: "tool-call",
    payload: { toolName: "progress_update", toolCallId: "hidden" },
  });
  const call = {
    type: "tool-call",
    payload: {
      toolName: "mastra_workspace_edit_file",
      toolCallId: "edit",
      args: { path: "/private/file", content: "secret" },
    },
  };
  log.onChunk(call);
  log.onChunk(call);
  const first = log.snapshot();
  log.onChunk({
    type: "tool-result",
    payload: {
      toolCallId: "edit",
      isError: true,
      result: "private error detail",
    },
  });
  now = 125_000;
  const saved = dispatchProgressSchema.parse(
    JSON.parse(JSON.stringify(log.snapshot(true))),
  );
  assert.deepEqual(saved, {
    started_at: 1_000,
    finished_at: 125_000,
    step_count: 1,
    steps: [{ tool: "mastra_workspace_edit_file", error: true }],
  });
  assert.ok(first.steps[0]);
  assert.equal(
    first.steps[0].error,
    false,
    "previous stream snapshots must be immutable",
  );
  assert.equal(first.finished_at, null);
});

test("large dispatches retain a bounded tail and accurate total count", () => {
  const log = createDispatchProgress();
  for (let i = 0; i < MAX_DISPATCH_STEPS + 12; i++) {
    log.onChunk({
      type: "tool-call",
      payload: { toolCallId: String(i), toolName: `tool_${i}` },
    });
  }
  const saved = log.snapshot(true);
  assert.equal(saved.step_count, 112);
  assert.equal(saved.steps.length, 100);
  assert.ok(saved.steps[0]);
  assert.equal(saved.steps[0].tool, "tool_12");
});
