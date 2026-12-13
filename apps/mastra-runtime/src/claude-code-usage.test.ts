import assert from "node:assert/strict";
import { test } from "node:test";

import { readUsageAnswer, usageCheckEnv } from "./claude-code-usage.js";

function answer(body: unknown, requestId = "agent-os-plan-usage") {
  return JSON.stringify({ type: "control_response", response: { request_id: requestId, subtype: "success", response: body } });
}

test("keeps valid quota windows and only aggregate request counts from the usage reply", () => {
  const resetsAt = "2026-12-01T00:00:00Z";
  const output = [
    answer({ rate_limits: {} }, "some-other-request"),
    answer({
      rate_limits: { five_hour: { utilization: 0, resets_at: resetsAt }, seven_day: { utilization: 76.5, resets_at: null } },
      session: { total_cost_usd: 42 },
      behaviors: { day: { request_count: 4 }, week: { request_count: 12, agents: [{ name: "private" }] } },
    }),
  ].join("\n");
  assert.deepEqual(readUsageAnswer(output), {
    windows: [{ minutes: 300, percent: 0, resetsAt: Date.parse(resetsAt) }, { minutes: 10080, percent: 76.5, resetsAt: null }],
    recentRequests: { day: 4, week: 12 },
  });
});

test("a setup token can report activity without any plan limits; missing usage stays unknown", () => {
  assert.deepEqual(readUsageAnswer(answer({
    rate_limits: null, behaviors: { day: { request_count: 0 }, week: { request_count: 3 } },
  })), { windows: [], recentRequests: { day: 0, week: 3 } });
  for (const output of ["", "malformed", answer({ rate_limits: { seven_day: { utilization: null } } })]) {
    assert.deepEqual(readUsageAnswer(output), { windows: [], recentRequests: null });
  }
});

test("the usage check lifts only the switch that stops Claude Code fetching plan usage", () => {
  const base = {
    PATH: "/usr/bin", HOME: "/h", CLAUDE_CONFIG_DIR: "/h/config",
    DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  };
  assert.deepEqual(usageCheckEnv(base), {
    PATH: "/usr/bin", HOME: "/h", CLAUDE_CONFIG_DIR: "/h/config",
    DISABLE_AUTOUPDATER: "1", DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1", DISABLE_BUG_COMMAND: "1",
  });
  // The sign-in driver's own environment is left as it was for every other command.
  assert.equal(base.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, "1");
});
