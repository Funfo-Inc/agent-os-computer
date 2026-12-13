import assert from "node:assert/strict";
import { test } from "node:test";

import { codexPlanWindows } from "./coding-cli-usage";

test("Codex windows use the plan's own durations and percentages, including zero", () => {
  assert.deepEqual(codexPlanWindows({ rate_limit: {
    primary_window: { used_percent: 0, limit_window_seconds: 10800, reset_at: 1234 },
    secondary_window: { used_percent: 92, limit_window_seconds: 604800 },
  } }), [
    { minutes: 180, percent: 0, resetsAt: 1234000 },
    { minutes: 10080, percent: 92, resetsAt: null },
  ]);
});

test("omits an absent or malformed window without hiding its valid sibling", () => {
  assert.deepEqual(codexPlanWindows({ rate_limit: {
    primary_window: { used_percent: null, limit_window_seconds: 18000 },
    secondary_window: { used_percent: 100, limit_window_seconds: 604800, reset_at: -1 },
  } }), [{ minutes: 10080, percent: 100, resetsAt: null }]);
  assert.deepEqual(codexPlanWindows(null), []);
});
