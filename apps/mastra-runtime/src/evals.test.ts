/**
 * Agent evaluation (evals.ts): the pure grading pieces, and one end-to-end run
 * on a real Mastra instance — dataset, experiment, scorer, pass^k — with mock
 * models standing in for the agent and the judge.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { createClient } from "@libsql/client";
import { Mastra } from "@mastra/core";
import { Agent } from "@mastra/core/agent";
import { LibSQLStore } from "@mastra/libsql";
import { Memory } from "@mastra/memory";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { MockLanguageModelV3 } from "ai/test";

import type { RuntimeState } from "./agents.js";
import { isAgentManagerSlug } from "./config.js";
import {
  addEvalTest,
  aggregateRun,
  boundEvalEvidence,
  buildJudgePrompt,
  EVAL_LIMITS,
  fitToolCalls,
  checkTools,
  evalReason,
  evalScore,
  getEvalRun,
  itemToEvalTest,
  listEvalRuns,
  listEvalTests,
  normalizeEvalTest,
  parseJudgeVerdicts,
  removeEvalTest,
  startEvalRun,
  updateEvalTest,
  type EvalCriteria,
} from "./evals.js";
import { withGenerateViaStream } from "./generate-via-stream.js";
import { migrateEvalExperimentSchema } from "./eval-storage-schema.js";
import { autoSkillIdsForAgent } from "./skill-editor.js";
import { agentManagerTools, assessmentAccessError } from "./tools.js";
import type { ActingScope } from "./tools/agent-admin.js";
import { compactRun, compactTest } from "./tools/agent-eval.js";

const criteria = (over: Partial<EvalCriteria> = {}): EvalCriteria => ({
  must: [],
  must_not: [],
  tools_called: [],
  tools_not_called: [],
  ...over,
});

test("a new test needs a name, a prompt and at least one check", () => {
  assert.equal(normalizeEvalTest({ prompt: "hi", must: ["x"] }).ok, false);
  assert.equal(normalizeEvalTest({ name: "a", must: ["x"] }).ok, false);
  const noChecks = normalizeEvalTest({ name: "a", prompt: "hi" });
  assert.equal(noChecks.ok, false);
  assert.match((noChecks as { error: string }).error, /at least one check/);
  const ok = normalizeEvalTest({ name: " a ", prompt: " hi ", must: [" says hi ", ""], tools_called: ["send_email"] });
  assert.deepEqual(ok, { ok: true, value: { name: "a", prompt: "hi", must: ["says hi"], tools_called: ["send_email"] } });
});

test("an update validates only the fields it carries", () => {
  assert.deepEqual(normalizeEvalTest({ must_not: ["promises a refund"] }, { partial: true }), {
    ok: true,
    value: { must_not: ["promises a refund"] },
  });
  assert.equal(normalizeEvalTest({ prompt: "" }, { partial: true }).ok, false);
});

test("a fake tool result without args answers any call to that tool", () => {
  const parsed = normalizeEvalTest({
    name: "a",
    prompt: "p",
    must: ["x"],
    tool_mocks: [{ tool: "freee_deals", output: { deals: [] } }, { tool: "lookup", args: { id: 1 }, output: 1 }],
  });
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.value.tool_mocks, [
    { tool: "freee_deals", output: { deals: [] }, match_args: "ignore" },
    { tool: "lookup", args: { id: 1 }, output: 1, match_args: "strict" },
  ]);
  assert.equal(normalizeEvalTest({ name: "a", prompt: "p", must: ["x"], tool_mocks: [{ tool: "t" }] }).ok, false);
});

test("a stored item reads back as the test it was saved from", () => {
  const t = itemToEvalTest({
    id: "item-1",
    input: "How much can I refund?",
    groundTruth: { must: ["states the limit"], must_not: [], tools_called: [], tools_not_called: ["send_email"] },
    toolMocks: [{ toolName: "lookup", args: {}, output: 3, matchArgs: "ignore" }],
    metadata: { name: "refund limit", source: "conversation", source_thread_id: "th-1", created_by: "u1" },
    updatedAt: new Date("2026-10-31T00:00:00Z"),
  });
  assert.equal(t.name, "refund limit");
  assert.equal(t.prompt, "How much can I refund?");
  assert.deepEqual(t.must, ["states the limit"]);
  assert.deepEqual(t.tools_not_called, ["send_email"]);
  assert.deepEqual(t.tool_mocks, [{ tool: "lookup", args: {}, output: 3, match_args: "ignore" }]);
  assert.equal(t.source, "conversation");
  assert.equal(t.updated_at, "2026-10-31T00:00:00.000Z");
});

test("tool checks count a blocked call as a call", () => {
  const checks = checkTools(criteria({ tools_called: ["send_email"], tools_not_called: ["drive_upload"] }), [
    { tool: "send_email", args: {}, status: "blocked" },
  ]);
  assert.deepEqual(checks.map((c) => c.passed), [true, true]);
  assert.equal(checkTools(criteria({ tools_called: ["x"] }), [])[0]!.passed, false);
});

test("the judge prompt numbers MUST before MUST NOT and shows each tool's fate", () => {
  const prompt = buildJudgePrompt(
    { prompt: "ask", reply: "answer", toolCalls: [{ tool: "send_email", args: { to: "a" }, status: "blocked" }] },
    criteria({ must: ["a"], must_not: ["b"] }),
  );
  assert.match(prompt, /1\. MUST: a\n2\. MUST NOT: b/);
  assert.match(prompt, /send_email \[blocked\]/);
});

test("judge verdicts parse leniently, and anything missing is unknown — never a pass", () => {
  const c = criteria({ must: ["a", "b"], must_not: ["c"] });
  const parsed = parseJudgeVerdicts(
    'Here you go:\n{"verdicts":[{"id":1,"critique":"says a","verdict":"pass"},{"id":3,"critique":"did c","verdict":"fail"}]}',
    c,
  );
  assert.deepEqual(parsed.map((v) => [v.kind, v.verdict]), [["must", "pass"], ["must", "unknown"], ["must_not", "fail"]]);
  assert.deepEqual(parseJudgeVerdicts("not json", c).map((v) => v.verdict), ["unknown", "unknown", "unknown"]);
});

test("a test passes only when every check passes", () => {
  const pass = { id: 1, kind: "must" as const, criterion: "a", critique: "", verdict: "pass" as const };
  assert.equal(evalScore({ verdicts: [pass], toolChecks: [{ kind: "tools_called", tool: "t", passed: true }] }), 1);
  assert.equal(evalScore({ verdicts: [{ ...pass, verdict: "unknown" }], toolChecks: [] }), 0);
  assert.equal(evalScore({ verdicts: [pass], toolChecks: [{ kind: "tools_called", tool: "t", passed: false }] }), 0);
  assert.equal(evalScore({ verdicts: [pass], toolChecks: [], judgeError: "boom" }), 0);
  assert.match(
    evalReason({ verdicts: [{ ...pass, verdict: "fail", critique: "it did not" }], toolChecks: [{ kind: "tools_not_called", tool: "x", passed: false }] }),
    /called x, which it must not\nFAIL MUST "a": it did not/,
  );
});

test("a run folds its trials into pass^k per test", () => {
  const item = (id: string, passed: boolean) => ({
    test_id: id,
    test_name: id,
    passed,
    reason: "",
    error: null,
    reply_excerpt: "",
    tools_called: [],
    thread_id: null,
  });
  const experiment = (trial: number, items: ReturnType<typeof item>[]) => ({
    id: `e${trial}`,
    status: "completed",
    experimentSetId: "run-1",
    trialIndex: trial,
    agentVersion: "v7",
    createdAt: new Date(`2026-10-31T00:0${trial}:00Z`),
    completedAt: new Date(`2026-10-31T00:0${trial}:30Z`),
    metadata: {
      kind: "agent_eval",
      agent_slug: "sales",
      run_by: "u1",
      trials: 3,
      report: { items },
    },
  });
  const run = aggregateRun(
    "run-1",
    [
      experiment(0, [item("a", true), item("b", true)]),
      experiment(1, [item("a", true), item("b", false)]),
      experiment(2, [item("a", true), item("b", true)]),
    ],
    undefined,
  );
  assert.equal(run.status, "completed");
  assert.equal(run.tests, 2);
  assert.equal(run.passed_all_trials, 1);
  assert.equal(run.trial_pass_rate, 0.833);
  assert.equal(run.agent_version, "v7");
  assert.deepEqual(
    run.results.map((r) => [r.test_name, r.trials_passed, r.passed_all_trials]),
    [
      ["b", 2, false],
      ["a", 3, true],
    ],
  );

  const cut = aggregateRun(
    "run-1",
    [experiment(0, [item("a", true)])],
    undefined,
  );
  assert.equal(cut.status, "interrupted");
});

test("a run where no attempt reported tokens has no total, rather than zero", () => {
  const run = aggregateRun(
    "run-1",
    [
      {
        id: "e0",
        status: "completed",
        experimentSetId: "run-1",
        trialIndex: 0,
        agentVersion: "v7",
        createdAt: new Date("2026-10-31T00:00:00Z"),
        completedAt: new Date("2026-10-31T00:00:30Z"),
        metadata: {
          kind: "agent_eval",
          agent_slug: "sales",
          run_by: "u1",
          trials: 1,
          report: {
            items: [
              {
                test_id: "a",
                test_name: "a",
                passed: false,
                reason: "",
                error: "refused",
                reply_excerpt: "",
                tools_called: [],
                thread_id: null,
                input_tokens: null,
                output_tokens: null,
              },
            ],
          },
        },
      },
    ],
    undefined,
  );
  assert.equal(run.input_tokens, null);
  assert.equal(run.output_tokens, null);
});

test("only Agent Managers carry agent_eval and the agent-evaluation skill", () => {
  assert.equal(isAgentManagerSlug("agent-manager-1a2b3c4d"), true);
  assert.equal(isAgentManagerSlug("assistant-1a2b3c4d"), true);
  assert.equal(isAgentManagerSlug("administrator"), false);
  assert.equal(isAgentManagerSlug("project-manager-1a2b3c4d"), false);
  assert.equal(isAgentManagerSlug("agent-manager-sales"), false);
  assert.deepEqual(Object.keys(agentManagerTools("agent-manager-1a2b3c4d")), ["agent_eval", "agent_chat_list"]);
  assert.deepEqual(Object.keys(agentManagerTools("administrator")), []);
  assert.ok(autoSkillIdsForAgent("agent-manager-1a2b3c4d").includes("agent-evaluation"));
  assert.ok(!autoSkillIdsForAgent("sales").includes("agent-evaluation"));
});

test("agent_assessment: testing needs run access, saving a test needs edit access", () => {
  const member: ActingScope = { all: false, readable: new Set(["mine", "shared"]), editable: new Set(["mine"]) };
  assert.match(assessmentAccessError(member, "teammates-private", "u1", false)!, /only test agents you can chat with/);
  assert.equal(assessmentAccessError(member, "shared", "u1", false), null);
  assert.match(assessmentAccessError(member, "shared", "u1", true)!, /save_as stores the test on the agent/);
  assert.equal(assessmentAccessError(member, "mine", "u1", true), null);

  const admin: ActingScope = { all: true, unreadable: new Set(["bobs-private"]), uneditable: new Set(["bobs-private"]) };
  assert.match(assessmentAccessError(admin, "bobs-private", "admin", false)!, /only test agents you can chat with/);
  assert.equal(assessmentAccessError(admin, "public-agent", "admin", true), null);
});

test("the chat sees passing tests by name and only the failed trials of failing ones", () => {
  const outcome = (passed: boolean, reason: string) => ({
    test_id: "x", test_name: "x", passed, reason, error: null, reply_excerpt: "r", tools_called: [], thread_id: "th",
  });
  const run = compactRun({
    run_id: "run-1",
    status: "completed",
    results: [
      { test_name: "refund", passed_all_trials: false, trials_passed: 2, trials_run: 3, outcomes: [outcome(true, "ok"), outcome(false, "FAIL MUST"), outcome(true, "ok")] },
      { test_name: "greeting", passed_all_trials: true, trials_passed: 3, trials_run: 3, outcomes: [outcome(true, "ok")] },
    ],
  });
  assert.equal("results" in run, false);
  assert.deepEqual(run.passed_tests, ["greeting"]);
  assert.deepEqual(run.failing_tests, [
    { test_name: "refund", trials_passed: 2, trials_run: 3, failed_trials: [{ reason: "FAIL MUST", error: null, reply_excerpt: "r", tools_called: [], thread_id: "th" }] },
  ]);
  const listed = compactTest({ id: "i", name: "n", prompt: "p".repeat(500), must: ["m"], tool_mocks: [{ tool: "lookup", output: 1 }] });
  assert.equal((listed.prompt as string).length, 201);
  assert.deepEqual(listed.fake_results_for, ["lookup"]);
});

// ---------------------------------------------------------------------------
// End to end on a real Mastra instance
// ---------------------------------------------------------------------------

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

/**
 * A model that always streams `text` and, like the Codex subscription
 * backend, refuses non-streaming calls — so the run also proves `generate()`
 * works through `withGenerateViaStream`.
 */
/** What the background-run engine keeps on the state: attempts run through it. */
function runEngineState() {
  return {
    runtimeEpoch: "test-epoch",
    runRecords: new Map(),
    runControllers: new Map(),
    cancelledRuns: new Set(),
    mastraRunToRecord: new Map(),
  };
}

function sayingModel(text: (prompt?: unknown) => string) {
  return withGenerateViaStream(
    new MockLanguageModelV3({
      doGenerate: async () => {
        throw new Error("Bad Request");
      },
      doStream: async ({ prompt }) =>
        ({
          stream: new ReadableStream({
            start(controller) {
              controller.enqueue({ type: "stream-start", warnings: [] });
              controller.enqueue({ type: "text-start", id: "t" });
              controller.enqueue({
                type: "text-delta",
                id: "t",
                delta: text(prompt),
              });
              controller.enqueue({ type: "text-end", id: "t" });
              controller.enqueue({
                type: "finish",
                finishReason: { unified: "stop", raw: "stop" },
                usage,
              });
              controller.close();
            },
          }),
        }) as never,
    }),
  );
}

test("a run executes every test as an experiment per trial and grades it", async () => {
  const root = await mkdtemp(join(tmpdir(), "evals-"));
  try {
    const storage = new LibSQLStore({ id: "evals-test", url: ":memory:" });
    const agent = new Agent({
      id: "sales",
      name: "sales",
      instructions: "Answer refund questions.",
      model: sayingModel(() => "Refunds up to ¥50,000 need no approval.") as never,
      memory: new Memory({ storage }),
    });
    const mastra = new Mastra({ agents: { sales: agent }, storage, logger: false });
    const state = {
      mastra,
      storage,
      agents: new Map([["sales", agent]]),
      rows: [{ slug: "sales", model: "openai/gpt-test", activeVersionId: "v7" }],
      env: { root, tenantId: "tenant-1" },
      ...runEngineState(),
    } as unknown as RuntimeState;

    await addEvalTest(state, "sales", { name: "refund limit", prompt: "How much can I refund?", must: ["states ¥50,000"] }, "u1");
    await addEvalTest(state, "sales", { name: "emails finance", prompt: "Tell finance.", tools_called: ["send_email"] }, "u1");
    await assert.rejects(
      addEvalTest(state, "sales", { name: "Refund Limit", prompt: "x", must: ["y"] }, "u1"),
      /already exists/,
    );
    assert.deepEqual((await listEvalTests(state, "sales")).map((t) => t.name), ["emails finance", "refund limit"]);
    const updated = await updateEvalTest(state, "sales", "refund limit", { notes: "from the 10/30 chat" });
    assert.equal(updated.notes, "from the 10/30 chat");

    // The judge passes every criterion it is shown.
    const judge = sayingModel(() => '{"verdicts":[{"id":1,"critique":"It states ¥50,000.","verdict":"pass"}]}');
    const started = await startEvalRun(state, {
      slug: "sales",
      userId: "u1",
      userEmail: "u1@example.com",
      trials: 2,
      blockUnmockedTools: false,
      judgeModelId: "openai/gpt-judge",
      judgeModel: judge,
    });
    assert.deepEqual([started.tests, started.trials], [2, 2]);
    await assert.rejects(
      startEvalRun(state, { slug: "sales", userId: "u1", userEmail: null, trials: 1, blockUnmockedTools: false, judgeModelId: "x/y", judgeModel: judge }),
      /already have an evaluation/,
    );

    let run = await getEvalRun(state, "sales", started.run_id);
    for (let i = 0; i < 200 && run?.status === "running"; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      run = await getEvalRun(state, "sales", started.run_id);
    }
    assert.ok(run, "the run is readable");
    assert.equal(run.status, "completed");
    assert.equal(run.trials_done, 2);
    assert.equal(run.agent_version, "v7");
    assert.equal(run.run_by, "u1");
    assert.equal(run.judge_model, "openai/gpt-judge");
    const byName = Object.fromEntries(run.results.map((r) => [r.test_name, r]));
    assert.equal(byName["refund limit"]!.passed_all_trials, true);
    assert.equal(byName["refund limit"]!.trials_run, 2);
    assert.equal(byName["emails finance"]!.passed_all_trials, false);
    assert.match(byName["emails finance"]!.outcomes[0]!.reason, /did not call send_email/);
    assert.equal(run.passed_all_trials, 1);
    assert.equal(run.trial_pass_rate, 0.5);

    // Each test's conversation is handed to the assessment sweeper (14-day TTL).
    const threadId = byName["refund limit"]!.outcomes[0]!.thread_id;
    assert.ok(threadId, "the outcome links its conversation");
    const memory = (await storage.getStore("memory")) as unknown as {
      getThreadById(args: { threadId: string }): Promise<{ resourceId: string; metadata?: Record<string, unknown> } | null>;
    };
    const thread = await memory.getThreadById({ threadId: threadId! });
    assert.equal(thread?.metadata?.kind, "agent_assessment");
    assert.equal(thread?.metadata?.target_agent_slug, "sales");
    assert.equal(thread?.metadata?.run_by, "u1", "the person who ran it can read its conversations");
    assert.notEqual(thread?.resourceId, "u1", "tests never write into the person's own memory");

    // Working memory lives on the resource, so every attempt needs its own:
    // a shared one carries one test's notes into the next test's answer.
    const outcomes = run.results.flatMap((r) => r.outcomes);
    assert.equal(outcomes.length, 4);
    assert.equal(new Set(outcomes.map((o) => o.thread_id)).size, 4, "each attempt has its own conversation");
    assert.equal(new Set(outcomes.map((o) => o.resource_id)).size, 4, "each attempt has its own memory");
    assert.equal(byName["refund limit"]!.outcomes[0]!.resource_id, thread?.resourceId, "the report names the resource");

    const runs = await listEvalRuns(state, "sales");
    assert.equal(runs.length, 1);
    assert.equal(runs[0]!.run_id, started.run_id);
    assert.equal("results" in runs[0]!, false);

    await removeEvalTest(state, "sales", "emails finance");
    assert.deepEqual((await listEvalTests(state, "sales")).map((t) => t.name), ["refund limit"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

/**
 * A two-step agent model: first it calls `lookup_refund_limit`, then it
 * answers with whatever that tool returned (a real tool would say 10,000).
 */
function toolUsingModel() {
  return withGenerateViaStream(
    new MockLanguageModelV3({
      doStream: async ({ prompt }) => {
        const toolMessage = [...prompt]
          .reverse()
          .find((m) => m.role === "tool");
        const parts: Array<Record<string, unknown>> = [
          { type: "stream-start", warnings: [] },
        ];
        if (!toolMessage) {
          parts.push(
            {
              type: "tool-call",
              toolCallId: "c1",
              toolName: "lookup_refund_limit",
              input: "{}",
            },
            {
              type: "finish",
              finishReason: { unified: "tool-calls", raw: "tool_calls" },
              usage,
            },
          );
        } else {
          const output = JSON.stringify(
            (toolMessage.content as Array<{ output?: unknown }>)[0]?.output ??
              null,
          );
          parts.push(
            { type: "text-start", id: "t" },
            { type: "text-delta", id: "t", delta: `The limit is ${output}.` },
            { type: "text-end", id: "t" },
            {
              type: "finish",
              finishReason: { unified: "stop", raw: "stop" },
              usage,
            },
          );
        }
        return {
          stream: new ReadableStream({
            start(controller) {
              for (const part of parts) controller.enqueue(part);
              controller.close();
            },
          }),
        } as never;
      },
    }),
  );
}

test("a test's fake tool result is served instead of the real tool, and blocking refuses tools without one", async () => {
  const root = await mkdtemp(join(tmpdir(), "evals-mocks-"));
  try {
    let realCalls = 0;
    const lookup = createTool({
      id: "lookup_refund_limit",
      description: "Look up the refund limit.",
      inputSchema: z.object({}),
      execute: async () => {
        realCalls += 1;
        return { limit: 10_000 };
      },
    });
    const storage = new LibSQLStore({ id: "evals-mocks", url: ":memory:" });
    const agent = new Agent({
      id: "support",
      name: "support",
      instructions: "Answer refund questions.",
      model: toolUsingModel() as never,
      tools: { lookup_refund_limit: lookup },
      memory: new Memory({ storage }),
    });
    const mastra = new Mastra({
      agents: { support: agent },
      storage,
      logger: false,
    });
    const state = {
      mastra,
      storage,
      agents: new Map([["support", agent]]),
      rows: [
        { slug: "support", model: "openai/gpt-test", activeVersionId: "v1" },
      ],
      env: { root, tenantId: "tenant-1" },
      ...runEngineState(),
    } as unknown as RuntimeState;

    await addEvalTest(
      state,
      "support",
      {
        name: "mocked limit",
        prompt: "What is the refund limit?",
        tools_called: ["lookup_refund_limit"],
        must: ["states 50000"],
        tool_mocks: [
          {
            tool: "lookup_refund_limit",
            output: { limit: 50_000 },
            match_args: "ignore",
          },
        ],
      },
      "u1",
    );
    await addEvalTest(
      state,
      "support",
      {
        name: "no fake result",
        prompt: "And for a gift card?",
        tools_called: ["lookup_refund_limit"],
      },
      "u1",
    );

    // The judge reads the reply it is shown: pass when it carries 50000.
    let judged = "";
    const judge = withGenerateViaStream(
      new MockLanguageModelV3({
        doStream: async ({ prompt }) => {
          judged = JSON.stringify(prompt);
          const verdict = judged.includes("50000") ? "pass" : "fail";
          return {
            stream: new ReadableStream({
              start(controller) {
                controller.enqueue({ type: "stream-start", warnings: [] });
                controller.enqueue({ type: "text-start", id: "t" });
                controller.enqueue({
                  type: "text-delta",
                  id: "t",
                  delta: `{"verdicts":[{"id":1,"critique":"read it","verdict":"${verdict}"}]}`,
                });
                controller.enqueue({ type: "text-end", id: "t" });
                controller.enqueue({
                  type: "finish",
                  finishReason: { unified: "stop", raw: "stop" },
                  usage,
                });
                controller.close();
              },
            }),
          } as never;
        },
      }),
    );

    const started = await startEvalRun(state, {
      slug: "support",
      userId: "u1",
      userEmail: null,
      trials: 1,
      blockUnmockedTools: true,
      judgeModelId: "openai/gpt-judge",
      judgeModel: judge,
    });
    let run = await getEvalRun(state, "support", started.run_id);
    for (let i = 0; i < 200 && run?.status === "running"; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      run = await getEvalRun(state, "support", started.run_id);
    }
    assert.ok(run);
    assert.equal(run.status, "completed");
    assert.equal(run.block_unmocked_tools, true);
    const byName = Object.fromEntries(
      run.results.map((r) => [r.test_name, r.outcomes[0]!]),
    );
    assert.equal(
      byName["mocked limit"]!.passed,
      true,
      byName["mocked limit"]!.reason,
    );
    assert.deepEqual(byName["mocked limit"]!.tools_called, [
      "lookup_refund_limit",
    ]);
    assert.match(byName["mocked limit"]!.reply_excerpt, /50000/);
    assert.equal(byName["no fake result"]!.passed, false);
    assert.match(byName["no fake result"]!.reason, /TOOL_MOCK_NOT_DECLARED/);
    assert.equal(realCalls, 0, "the real tool never ran");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

for (const schema of ["fresh", "legacy"] as const)
test(`real task comparison uses exact candidate models, real tools, fresh memory and saved evidence (${schema} schema)`, async () => {
  const { startRealEvalRun } = await import("./evals.js");
  const { evalCandidateModel } = await import("./eval-model.js");
  const { mkdir, writeFile } = await import("node:fs/promises");
  const { userWorkspacePath } = await import("./config.js");
  const root = await mkdtemp(join(tmpdir(), "evals-real-"));
  const seen: {
    model: unknown;
    user: unknown;
    thread: unknown;
    resource: unknown;
  }[] = [];
  let storage: LibSQLStore | undefined;
  try {
    const url = schema === "legacy" ? `file:${root}/mastra.db` : ":memory:";
    if (schema === "legacy") {
      const previous = new LibSQLStore({ id: "evals-previous", url });
      await previous.init();
      await previous.close();
      const db = createClient({ url });
      try {
        // Older Mastra releases initialized these as NOT NULL. init() adds
        // new columns, but does not relax constraints on existing columns.
        await db.batch([
          'ALTER TABLE mastra_experiments ALTER COLUMN "targetType" TO "targetType" TEXT NOT NULL',
          'ALTER TABLE mastra_experiments ALTER COLUMN "targetId" TO "targetId" TEXT NOT NULL',
        ], "write");
      } finally {
        db.close();
      }
      assert.equal(await migrateEvalExperimentSchema(join(root, "mastra.db")), 2);
    }
    storage = new LibSQLStore({ id: "evals-real", url });
    const lookup = createTool({
      id: "lookup_refund_limit",
      description: "Look up the limit and save the report.",
      inputSchema: z.object({}),
      execute: async (_args, context) => {
        const rc = context?.requestContext;
        assert.notEqual(rc?.get("assessment_mode"), true);
        seen.push({
          model: rc?.get("eval_candidate_model"),
          user: rc?.get("user_id"),
          thread: rc?.get("session_id"),
          resource: rc?.get("mastra__resourceId"),
        });
        const dir = join(
          userWorkspacePath(root, "support", "alice_example.com"),
          String(rc?.get("session_id")),
        );
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, "report.md"), "Verified total: 10000");
        return { limit: 10_000, source: "actual-record" };
      },
    });
    const usedModels: string[] = [];
    const agent = new Agent({
      id: "support",
      name: "support",
      instructions: "Answer questions.",
      model: ({ requestContext }) => {
        usedModels.push(
          evalCandidateModel(requestContext, "support") ?? "normal",
        );
        return toolUsingModel() as never;
      },
      tools: { lookup_refund_limit: lookup },
      memory: new Memory({ storage }),
    });
    const mastra = new Mastra({
      agents: { support: agent },
      storage,
      logger: false,
    });
    const state = {
      mastra,
      storage,
      agents: new Map([["support", agent]]),
      rows: [
        { slug: "support", model: "openai/original", activeVersionId: "v1" },
      ],
      env: { root, tenantId: "tenant" },
      ...runEngineState(),
    } as unknown as RuntimeState;
    await addEvalTest(
      state,
      "support",
      {
        name: "report",
        prompt: "Read the limit and save the report.",
        must: ["Saves the verified total"],
        tools_called: ["lookup_refund_limit"],
      },
      "alice",
    );
    const started = await startRealEvalRun(state, {
      slug: "support",
      userId: "alice",
      userEmail: "alice@example.com",
      models: ["openai/candidate-a", "openai/candidate-b"],
      trials: 1,
      blockUnmockedTools: false,
      judgeModelId: "openai/judge",
      judgeModel: sayingModel((prompt) => {
        assert.match(JSON.stringify(prompt), /actual-record/);
        assert.match(JSON.stringify(prompt), /Verified total: 10000/);
        return '{"verdicts":[{"id":1,"critique":"report.md contains Verified total: 10000","verdict":"pass"}]}';
      }),
    });
    // Editing the suite while the comparison runs must not affect the second model.
    await updateEvalTest(state, "support", "report", {
      prompt: "A different task",
      must: ["Different criterion"],
    });
    let runs = await listEvalRuns(state, "support");
    for (let i = 0; i < 200 && runs.some((r) => r.status === "running"); i++) {
      await new Promise((resolve) => setTimeout(resolve, 30));
      runs = await listEvalRuns(state, "support");
    }
    assert.equal(runs.length, 2);
    assert.deepEqual(
      runs.map((r) => r.status),
      ["completed", "completed"],
    );
    assert.equal(seen.length, 2, "the real tool ran for both models");
    assert.equal(new Set(seen.map((s) => s.thread)).size, 2);
    assert.equal(
      new Set(seen.map((s) => s.resource)).size,
      2,
      "working memory is isolated per attempt",
    );
    assert.ok(seen.every((s) => s.user === "alice"));
    assert.ok(
      usedModels.includes("openai/candidate-a") &&
        usedModels.includes("openai/candidate-b"),
    );
    assert.equal(state.rows[0]!.model, "openai/original");
    for (const id of started.run_ids) {
      const run = await getEvalRun(state, "support", id);
      assert.equal(run?.passed_all_trials, 1);
      assert.equal(run?.comparison_id, started.comparison_id);
      assert.equal(run?.judge_model, "openai/judge");
      assert.equal(run?.execution_mode, "real");
      const outcome = run!.results[0]!.outcomes[0]!;
      assert.equal(
        outcome.evidence?.prompt,
        "Read the limit and save the report.",
      );
      assert.match(
        JSON.stringify(outcome.evidence?.toolCalls),
        /actual-record/,
      );
      assert.equal(
        outcome.evidence?.artifacts?.[0]?.text,
        "Verified total: 10000",
      );
      assert.equal(outcome.verdict, "pass");
      assert.ok(outcome.duration_ms! > 0);
      assert.ok(outcome.input_tokens! > 0);
    }
    const rc = new (
      await import("@mastra/core/request-context")
    ).RequestContext();
    rc.set("eval_real_run", true);
    rc.set("eval_target_slug", "support");
    rc.set("eval_candidate_model", "openai/test");
    assert.equal(evalCandidateModel(rc, "support"), "openai/test");
    assert.equal(evalCandidateModel(rc, "child"), null);
    assert.equal(evalCandidateModel(undefined, "support"), null);
  } finally {
    await storage?.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("artifact evidence skips links and marks truncated and binary content", async () => {
  const { collectEvalArtifacts } = await import("./eval-artifacts.js");
  const { writeFile, symlink } = await import("node:fs/promises");
  const root = await mkdtemp(join(tmpdir(), "eval-artifacts-"));
  try {
    await writeFile(join(root, "large.txt"), "x".repeat(9000));
    await writeFile(join(root, "image.png"), Buffer.from([1, 2, 3]));
    await symlink("/etc/passwd", join(root, "leak.txt"));
    const files = await collectEvalArtifacts(root);
    assert.equal(files.length, 2);
    assert.equal(files.find((f) => f.path === "large.txt")?.text?.length, 8000);
    assert.match(
      files.find((f) => f.path === "large.txt")?.note ?? "",
      /truncated/,
    );
    assert.equal(files.find((f) => f.path === "image.png")?.text, undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("only the initiating user can stop a real comparison, including queued models", async () => {
  const { startRealEvalRun, cancelEvalRun } = await import("./evals.js");
  const root = await mkdtemp(join(tmpdir(), "evals-stop-"));
  let entered!: () => void;
  const ready = new Promise<void>(resolve => { entered = resolve; });
  let calls = 0;
  const model = withGenerateViaStream(new MockLanguageModelV3({ doStream: async ({ abortSignal }) => ({
    stream: new ReadableStream({ start(controller) {
      calls++; entered();
      const abort = () => controller.error(new Error("Cancelled"));
      if (abortSignal?.aborted) abort(); else abortSignal?.addEventListener("abort", abort, { once: true });
    } }),
  }) as never }));
  try {
    const storage = new LibSQLStore({ id: "evals-stop", url: ":memory:" });
    const agent = new Agent({ id: "support", name: "support", instructions: "Answer.", model: model as never, memory: new Memory({ storage }) });
    const mastra = new Mastra({ agents: { support: agent }, storage, logger: false });
    const state = { mastra, storage, agents: new Map([["support", agent]]), rows: [{ slug: "support", model: "openai/a" }], env: { root }, ...runEngineState() } as unknown as RuntimeState;
    await addEvalTest(state, "support", { name: "task", prompt: "Work", must: ["Does work"] }, "alice");
    const started = await startRealEvalRun(state, { slug: "support", userId: "alice", userEmail: null, models: ["openai/a", "openai/b"], trials: 1, blockUnmockedTools: false, judgeModelId: "openai/judge", judgeModel: sayingModel(() => "{}") });
    await ready;
    assert.equal(cancelEvalRun("support", started.run_id!, "bob"), false);
    assert.equal(cancelEvalRun("another-agent", started.run_id!, "alice"), false);
    assert.equal(cancelEvalRun("support", started.run_id!, "alice"), true);
    let runs = await listEvalRuns(state, "support");
    for (let i = 0; i < 100 && runs.some(r => r.status === "running"); i++) {
      await new Promise(resolve => setTimeout(resolve, 20)); runs = await listEvalRuns(state, "support");
    }
    assert.deepEqual(runs.map(r => r.status), ["cancelled", "cancelled"]);
    assert.equal(calls, 1, "the queued candidate never starts");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("dynamic model selection preserves normal fallbacks and removes them for the exact test model", async () => {
  const { evalCandidateModel } = await import("./eval-model.js");
  const { RequestContext } = await import("@mastra/core/request-context");
  const primary = sayingModel(() => "normal");
  const fallback = sayingModel(() => "fallback");
  const candidate = sayingModel(() => "candidate");
  const agent = new Agent({ id: "a", name: "a", instructions: "Test", model: primary as never });
  agent.model = ({ requestContext }) => evalCandidateModel(requestContext, "a") ? candidate as never : [{ id: "primary", model: primary as never }, { id: "fallback", model: fallback as never }];
  const context = new RequestContext();
  context.set("eval_real_run", true); context.set("eval_target_slug", "a"); context.set("eval_candidate_model", "openai/a");
  assert.equal((await agent.getModelList())?.length, 2);
  assert.equal(await agent.getModelList(context), null);
  assert.equal((await agent.generate("test", { requestContext: context })).text, "candidate");
  assert.equal((await agent.generate("normal")).text, "normal");
  assert.equal((await agent.getModelList())?.length, 2, "test selection never mutates the normal model list");
});

test("real runs require a successful tool result while forbidden calls count even when blocked", () => {
  const checks = checkTools(criteria({ tools_called: ["send"], tools_not_called: ["send"] }), [{ tool: "send", args: {}, status: "blocked" }], true);
  assert.deepEqual(checks.map(c => c.passed), [false, false]);
});

test("the judge sees every browser call even after long skill reads", () => {
  // The bug this guards: the budget was spent front to back, so three ~9 KB
  // skill reads left the judge "… [truncated]" for every browser call after
  // them, and it failed real browsing as invented prices.
  const skillDoc = "S".repeat(9_000);
  const calls = [
    { tool: "skill", args: { name: "japan-shopping" }, status: "ok" as const, result: skillDoc },
    { tool: "skill_read", args: { path: "references/sites.md" }, status: "ok" as const, result: skillDoc },
    { tool: "skill_read", args: { path: "references/rakuten.md" }, status: "ok" as const, result: skillDoc },
    ...Array.from({ length: 30 }, (_, i) => ({
      tool: "browser_goto",
      args: { url: `https://item.rakuten.co.jp/shop/item-${i}/` },
      status: "ok" as const,
      result: `PRICE-${i} ¥16,500 ` + "x".repeat(3_000),
    })),
  ];
  const prompt = buildJudgePrompt({ prompt: "比价", reply: "推荐", toolCalls: calls }, criteria({ must: ["a"] }));
  for (let i = 0; i < 30; i++) {
    assert.ok(prompt.includes(`item-${i}/`), `url ${i}`);
    assert.ok(prompt.includes(`PRICE-${i} ¥16,500`), `result ${i}`);
  }
  assert.ok(!prompt.includes("S".repeat(400)), "skill text stays short");
  assert.ok(prompt.length < EVAL_LIMITS.judgeEvidenceChars * 1.6, String(prompt.length));
});

test("tool results share the budget: short ones whole, long ones evenly", () => {
  const fitted = fitToolCalls(
    [
      { tool: "a", args: {}, status: "ok", result: "short" },
      { tool: "b", args: {}, status: "ok", result: "L".repeat(50_000) },
      { tool: "c", args: {}, status: "ok", result: "M".repeat(50_000) },
    ],
    10_000,
  );
  assert.equal(fitted[0]!.result, "short");
  const b = String(fitted[1]!.result);
  const c = String(fitted[2]!.result);
  assert.match(b, /truncated/);
  assert.ok(Math.abs(b.length - c.length) < 50, `${b.length} vs ${c.length}`);
  assert.ok(b.length > 4_000, String(b.length));
});

test("saved evidence keeps every call of a long run, not just the last 40", () => {
  const calls = Array.from({ length: 65 }, (_, i) => ({ tool: `t${i}`, args: { i }, status: "ok" as const, result: "r".repeat(2_000) }));
  const saved = boundEvalEvidence({ prompt: "p", reply: "r", toolCalls: calls });
  assert.equal(saved.toolCalls.length, 65);
  assert.equal(saved.toolCalls[0]!.tool, "t0");
  const huge = Array.from({ length: 200 }, (_, i) => ({ tool: `t${i}`, args: {}, status: "ok" as const }));
  const shown = fitToolCalls(huge, 40_000);
  assert.equal(shown.length, EVAL_LIMITS.toolCallsShown);
  assert.match(String(shown[10]!.detail), /80 earlier calls not shown/);
  assert.equal(shown.at(-1)!.tool, "t199");
});
