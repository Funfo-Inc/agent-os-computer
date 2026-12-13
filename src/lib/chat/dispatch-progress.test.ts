import assert from "node:assert/strict";
import { test } from "node:test";
import {
  dispatchActivity,
  parseDispatchProgress,
  type DispatchProgress,
} from "./dispatch-progress";
import { parseDispatchResult } from "./dispatch-result";

const progress: DispatchProgress = {
  started_at: 1_000,
  finished_at: 125_000,
  step_count: 3,
  steps: [
    { tool: "web_search", error: false },
    { tool: "mastra_workspace_edit_file", error: false },
    { tool: "mastra_workspace_edit_file", error: true },
  ],
};

test("saved tool results restore the same localized activity without a live context", () => {
  for (const envelope of [false, true]) {
    const result = {
      agent: "dana",
      status: "succeeded",
      result_text: "Here it is.",
      progress,
    };
    const saved = parseDispatchResult(
      JSON.stringify(envelope ? { value: result } : result),
    );
    assert.deepEqual(saved?.progress, progress);
    const activity = dispatchActivity(saved!.progress!, "done", "en", 999_000);
    assert.equal(activity.statusLine, "✓ 3 steps · 2m 4s");
    assert.deepEqual(activity.steps, [
      "🔎 Searching the web",
      "✏️ Editing files",
      "✏️ Editing files ⚠️",
    ]);
    assert.match(
      dispatchActivity(saved!.progress!, "done", "ja", 999_000).statusLine!,
      /3 ステップ/,
    );
    assert.match(
      dispatchActivity(saved!.progress!, "done", "zh", 999_000).statusLine!,
      /3 个步骤/,
    );
  }
});

test("old results and malformed activity never fabricate progress", () => {
  assert.equal(
    parseDispatchResult(
      JSON.stringify({ status: "succeeded", result_text: "Old reply" }),
    )?.progress,
    null,
  );
  assert.equal(parseDispatchResult("The request failed")?.status, "failed");
  for (const bad of [
    null,
    {},
    { ...progress, started_at: NaN },
    { ...progress, finished_at: 0 },
    { ...progress, step_count: -1 },
  ]) {
    assert.equal(parseDispatchProgress(bad), null);
  }
});

test("running elapsed time freezes at the saved end, and stopped work never claims success", () => {
  assert.equal(
    dispatchActivity(
      { ...progress, finished_at: null },
      "working",
      "en",
      11_000,
    ).statusLine,
    "3 steps · 10s",
  );
  // Still queued: the wait, and no "0 steps".
  assert.equal(
    dispatchActivity(
      { ...progress, finished_at: null, step_count: 0, steps: [] },
      "working",
      "en",
      11_000,
    ).statusLine,
    "10s",
  );
  assert.equal(
    dispatchActivity(progress, "stopped", "en", 999_000).statusLine,
    "⏹ Stopped · 3 steps · 2m 4s",
  );
  assert.equal(
    dispatchActivity(
      { ...progress, finished_at: null },
      "stopped",
      "en",
      999_000,
    ).statusLine,
    "⏹ Stopped · 3 steps",
  );
});
