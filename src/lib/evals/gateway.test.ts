import assert from "node:assert/strict";
import { test } from "node:test";
import { evalOperation, runRequest, runSummary, visibleRun } from "./gateway";
import { runPassRate, type EvalRunDetail } from "./types";
import { OPENROUTER_MODEL_PATTERN } from "../../../apps/mastra-runtime/src/openrouter-model";

const run: EvalRunDetail = {
  run_id: "run",
  agent_slug: "agent",
  run_by: "alice",
  status: "completed",
  started_at: null,
  completed_at: null,
  agent_version: "version",
  trials: 3,
  trials_done: 3,
  judge_model: "codex/test",
  block_unmocked_tools: true,
  label: null,
  tests: 2,
  passed_all_trials: 1,
  trial_pass_rate: 0.8,
  details_visible: true,
  results: [
    {
      test_id: "test",
      test_name: "Private",
      passed_all_trials: false,
      trials_passed: 1,
      trials_run: 3,
      outcomes: [
        {
          test_id: "test",
          test_name: "Private",
          passed: false,
          reason: "Private reasoning",
          error: null,
          reply_excerpt: "Private reply",
          tools_called: [],
          thread_id: "private-thread",
        },
      ],
    },
  ],
};
test("other people and unknown owners receive only explicitly projected run totals", () => {
  assert.equal(visibleRun(run, "alice").results?.length, 1);
  for (const result of [
    visibleRun(run, "bob"),
    visibleRun({ ...run, run_by: null }, "alice"),
    runSummary(run),
  ]) {
    assert.doesNotMatch(
      JSON.stringify(result),
      /Private|private-thread|results/,
    );
  }
  assert.equal(visibleRun(run, "bob").details_visible, false);
});
test("a summary calls a test run a test, whatever an older computer calls it", () => {
  assert.equal(runSummary({ ...run, execution_mode: "real" }).execution_mode, "real");
  assert.equal(runSummary(run).execution_mode, "test");
  assert.equal(
    runSummary({ ...run, execution_mode: "legacy" as never }).execution_mode,
    "test",
  );
});
test("real-task runs preserve authenticated identity and explicitly select candidate and judge models", () => {
  const result = runRequest(
    {
      trials: 3,
      user_id: "victim",
      user_email: "victim@example.com",
      caller_agent_slug: "other",
      block_unmocked_tools: false,
      models: ["openai/candidate-a", "codex/candidate-b"],
      judge_model: "openai/judge",
      locale: "ja",
    },
    { userId: "alice", userEmail: "alice@example.com" },
    "agent",
  );
  assert.deepEqual(result, {
    trials: 3,
    user_id: "alice",
    user_email: "alice@example.com",
    caller_agent_slug: "agent",
    block_unmocked_tools: false,
    models: ["openai/candidate-a", "codex/candidate-b"],
    judge_model: "openai/judge",
    locale: "ja",
    label: null,
  });
  for (const trials of [0, 2, 4, "3", null, NaN])
    assert.throws(() =>
      runRequest({ trials }, { userId: "alice", userEmail: null }, "agent"),
    );
});
test("the evaluation gateway rejects arbitrary admin paths and unsupported method combinations", () => {
  for (const path of [
    [],
    ["agents"],
    ["..", "tests"],
    ["tests", "../agents"],
    ["runs", "id", "extra"],
    ["tests", "a/b"],
  ])
    assert.equal(evalOperation("GET", path), null);
  assert.deepEqual(evalOperation("PATCH", ["tests", "123-abc"]), {
    edit: true,
    start: false,
  });
  assert.deepEqual(evalOperation("POST", ["runs"]), {
    edit: false,
    start: true,
  });
  assert.equal(evalOperation("DELETE", ["runs", "id"]), null);
  assert.equal(evalOperation("POST", ["runs", "id"]), null);
});
test("a partial, failed or interrupted run is never presented as a final pass rate", () => {
  assert.equal(runPassRate(run), 50);
  assert.equal(runPassRate({ ...run, status: "running" }), null);
  assert.equal(runPassRate({ ...run, status: "failed" }), null);
  assert.equal(runPassRate({ ...run, status: "interrupted" }), null);
  assert.equal(runPassRate({ ...run, tests: 0 }), null);
});
test("test conversations require ownership and an exact thread listed in that run", async () => {
  const { canReadEvalConversation, evalConversationMessages } = await import(
    "./gateway"
  );
  assert.equal(canReadEvalConversation(run, "alice", "private-thread"), true);
  assert.equal(canReadEvalConversation(run, "bob", "private-thread"), false);
  assert.equal(canReadEvalConversation(run, "alice", "another-thread"), false);
  assert.equal(
    canReadEvalConversation(
      { ...run, run_by: null },
      "alice",
      "private-thread",
    ),
    false,
  );
  assert.deepEqual(
    evalConversationMessages([
      { role: "system", content: "Internal instructions" },
      {
        role: "user",
        content: { parts: [{ type: "text", text: "Question" }] },
      },
      {
        role: "assistant",
        content: {
          parts: [
            { type: "reasoning", text: "Hidden reasoning" },
            { type: "text", text: "Answer" },
            { type: "tool-invocation", value: "Secret" },
          ],
        },
      },
      { role: "tool", content: "Raw tool payload" },
    ]),
    [
      { role: "user", text: "Question" },
      { role: "assistant", text: "Answer" },
    ],
  );
});

test("real-task requests reject missing, oversized and arbitrary endpoint models", () => {
  for (const models of [
    [],
    ["https://host/model"],
    ["openai/a/b"],
    Array(4).fill("openai/a"),
    [null],
    undefined,
  ]) {
    assert.throws(() =>
      runRequest(
        { trials: 1, models, judge_model: "openai/judge" },
        { userId: "alice", userEmail: null },
        "agent",
      ),
    );
  }
  assert.throws(() =>
    runRequest(
      { trials: 1, models: ["openai/a"], judge_model: "https://host" },
      { userId: "alice", userEmail: null },
      "agent",
    ),
  );
});

test("real-task requests accept OpenRouter models by the agent computer's own rule", () => {
  const ok = (model: string) => {
    try {
      runRequest({ trials: 1, models: [model], judge_model: "anthropic/claude-opus-5-5" }, { userId: "alice", userEmail: null }, "agent");
      return true;
    } catch {
      return false;
    }
  };
  assert.equal(ok("openrouter/deepseek/deepseek-v4.1-flash-1017@digitalocean"), true);
  // The control plane must refuse nothing the agent computer accepts, and the reverse.
  for (const id of [
    "openrouter/deepseek/deepseek-v4.1-flash-1017",
    "openrouter/deepseek/deepseek-v4.1-flash:batch@deepinfra/fp8",
    "openrouter/deepseek",
    "openrouter/deepseek/deepseek-v4@DigitalOcean",
    "openrouter/deepseek/deepseek-v4@digitalocean@other",
    "openrouter/a/b/c",
  ]) {
    assert.equal(ok(id), OPENROUTER_MODEL_PATTERN.test(id), id);
  }
});
