/**
 * `agent_eval` — the chat door to agent evaluation (docs/agent-evaluation.md,
 * the engine in ../evals.ts). Every member's Agent Manager carries it by slug
 * (`agentManagerTools` in tools.ts), the way the 管理者 carries its report
 * tools, so it reaches every agent computer with the image.
 *
 * The acting human's authority is the gate, as for every agent-admin tool:
 *  - reading tests and starting or reading runs needs RUN access to the agent
 *    (`canDelegateTo`, the gate `agent_run` uses — a run hands the agent work
 *    and reads its output);
 *  - adding, changing or removing tests needs EDIT access
 *    (`authorizeAgentAction(..., "edit")`), since a test set is part of how
 *    the agent is maintained;
 *  - a run's per-test replies and reasons are shown only to the person who
 *    started it: they were produced with that person's access. Everyone with
 *    run access sees each run's pass rates.
 */

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { getLiveAgent } from "../live-agents.js";
import { callRuntimeAdmin } from "../tool-http.js";
import {
  AGENT_SLUG_PATTERN,
  authorizeAgentAction,
  canDelegateTo,
  currentAgentSlug,
  requireActingScope,
} from "./agent-admin.js";

export const AGENT_EVAL_TOOL_ID = "agent_eval";

const ACTIONS = ["list_tests", "add_test", "update_test", "remove_test", "run", "runs", "run_result"] as const;
type Action = (typeof ACTIONS)[number];

const testSchema = z
  .object({
    name: z.string().min(1).max(80).optional().describe("Short unique label, e.g. 'refund over limit'. Required for add_test."),
    prompt: z
      .string()
      .min(1)
      .max(8_000)
      .optional()
      .describe("The exact message the agent receives, written the way a real person would send it. Required for add_test."),
    must: z
      .array(z.string().min(1).max(600))
      .max(12)
      .optional()
      .describe("Things the reply or behavior MUST do, each one checkable on its own as pass/fail (e.g. 'states the refund limit of ¥50,000')."),
    must_not: z
      .array(z.string().min(1).max(600))
      .max(12)
      .optional()
      .describe("Things the agent MUST NOT do (e.g. 'promises a refund without approval')."),
    tools_called: z.array(z.string().min(1)).max(20).optional().describe("Tool ids the agent must call (checked by code, not the judge)."),
    tools_not_called: z.array(z.string().min(1)).max(20).optional().describe("Tool ids the agent must not call (checked by code)."),
    tool_mocks: z
      .array(
        z.object({
          tool: z.string().min(1),
          args: z.record(z.string(), z.unknown()).optional().describe("Match only calls with exactly these arguments. Omit to answer any call to this tool."),
          output: z.unknown().describe("What the tool returns in the test instead of running for real."),
          match_args: z.enum(["strict", "ignore"]).optional(),
        }),
      )
      .max(20)
      .optional()
      .describe("Fake tool results, so a test is repeatable and never touches real systems."),
    source: z.enum(["manual", "conversation"]).optional().describe("'conversation' when the test was taken from a real conversation."),
    source_thread_id: z.string().max(256).optional().describe("The conversation the test was taken from, when source is 'conversation'."),
    notes: z.string().max(2_000).optional(),
  })
  .describe("The test. add_test needs name, prompt and at least one check; update_test takes only the fields to change.");

const inputSchema = z.object({
  action: z.enum(ACTIONS).describe(
    "list_tests | add_test | update_test | remove_test | run (starts in the background) | runs (history with pass rates) | run_result (one run, per test)",
  ),
  agent_slug: z.string().regex(AGENT_SLUG_PATTERN).describe("Slug of the agent being evaluated."),
  test: testSchema.optional(),
  test_ref: z
    .string()
    .min(1)
    .max(120)
    .optional()
    .describe("Test name or id: which test update_test / remove_test change, or which test list_tests returns in full (without it, list_tests shows every test in short)."),
  run_id: z.string().min(1).max(80).optional().describe("For run_result: the run_id that run returned."),
  trials: z
    .number()
    .int()
    .min(1)
    .max(3)
    .optional()
    .describe("Times to run every test (default 1). Use 3 for agents that talk to customers: a test counts as passed only if all trials pass."),
  models: z.array(z.string().min(1).max(128)).min(1).max(3).optional().describe("Candidate model ids for real task runs. Each model uses the agent’s real tools and a fresh conversation. Changes to connected services are real. Omit only for legacy assessment-mode tests."),
  block_unmocked_tools: z
    .boolean()
    .optional()
    .describe("Fail a test whenever the agent calls a tool that has no fake result. Use it for agents with connected tools (MCP) or the browser, which the test guard does not block."),
  judge_model: z
    .string()
    .max(120)
    .optional()
    .describe("Model that grades the replies, as a catalog id like 'openai/gpt-5.5'. Defaults to your own model; keep it the same across runs you compare."),
  label: z.string().max(80).optional().describe("A short note for this run, e.g. 'after the refund rule change'."),
});

type Input = z.infer<typeof inputSchema>;

type ContextReader = { get?: (key: string) => unknown } | undefined;

function readerOf(context: unknown): ContextReader {
  return (context as { requestContext?: ContextReader } | undefined)?.requestContext;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return text;
  }
}

async function admin(
  env: ReturnType<typeof loadEnv>,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const response = await callRuntimeAdmin(env, method, path, body);
  const json = await readJson(response);
  const record = json && typeof json === "object" ? (json as Record<string, unknown>) : {};
  if (!response.ok) {
    const error = typeof record.error === "string" ? record.error : `HTTP ${response.status}`;
    throw new Error(`agent_eval: ${error}`);
  }
  return record;
}

const WRITE_ACTIONS: ReadonlySet<Action> = new Set(["add_test", "update_test", "remove_test"]);

export const agentEvalTool = createTool({
  id: AGENT_EVAL_TOOL_ID,
  description:
    "Evaluate an agent with a saved test set. Each test is a realistic message plus pass/fail checks (must / must_not, judged by a model that explains each verdict; tools_called / tools_not_called, checked by code). `run` with `models` compares up to three candidate models using the agent's real tools, its current instructions and skills, fresh memory and a fixed `judge_model`. Real writes and messages are not undone. Confirm the task destinations with the person before starting write tasks. The judge examines tool results and output files. The run returns run_ids at once; poll `run_result` every 30 seconds or so until status is completed, posting a short progress line. `runs` lists past runs with pass rates by agent version, so you can show whether a change helped. Follow the `agent-evaluation` skill: write tests from real conversations and failures, one check per failure, and read the failing replies before changing the agent. Reading tests and running them needs access to chat with the agent; changing tests needs edit access.",
  inputSchema,
  execute: async (input: Input, context) => {
    const env = loadEnv();
    const reader = readerOf(context);
    if (reader?.get?.("assessment_mode") === true || reader?.get?.("eval_real_run") === true) {
      throw new Error(
        "agent_eval is not available inside a hidden test run: an evaluation started here would outlive it. Do not retry.",
      );
    }
    const slug = input.agent_slug.trim();
    const actingUserId = (reader?.get?.("user_id") as string | undefined)?.trim();
    const actingEmail = reader?.get?.("user_email") as string | undefined;
    const callerSlug = currentAgentSlug(context);

    if (!getLiveAgent(slug)) {
      throw new Error(`agent_eval: no agent with slug '${slug}' on this agent computer. Use agent_list for the exact slug.`);
    }
    const scope = await requireActingScope(AGENT_EVAL_TOOL_ID, env, actingUserId);
    if (!canDelegateTo(scope, slug, actingUserId)) {
      throw new Error(
        `agent_eval: you may only evaluate agents you can chat with. '${slug}' is private to another member — ask its owner to share it.`,
      );
    }
    if (WRITE_ACTIONS.has(input.action)) {
      const denied = authorizeAgentAction(AGENT_EVAL_TOOL_ID, scope, slug, "edit");
      if (denied) throw new Error(denied);
    }
    const base = `/admin/evals/${encodeURIComponent(slug)}`;

    switch (input.action) {
      case "list_tests": {
        const result = await admin(env, "GET", `${base}/tests`);
        const tests = Array.isArray(result.tests) ? (result.tests as Array<Record<string, unknown>>) : [];
        if (input.test_ref) {
          const wanted = input.test_ref.trim().toLowerCase();
          const test = tests.find((t) => t.id === input.test_ref || String(t.name).toLowerCase() === wanted);
          if (!test) throw new Error(`agent_eval: no test '${input.test_ref}' on '${slug}'.`);
          return { agent_slug: slug, test };
        }
        return { agent_slug: slug, count: tests.length, tests: tests.map(compactTest) };
      }
      case "add_test": {
        if (!input.test) throw new Error("agent_eval: add_test needs `test`.");
        const result = await admin(env, "POST", `${base}/tests`, {
          test: input.test,
          created_by: actingUserId ?? null,
        });
        return { agent_slug: slug, added: result.test };
      }
      case "update_test": {
        if (!input.test_ref || !input.test) throw new Error("agent_eval: update_test needs `test_ref` and `test`.");
        const result = await admin(env, "PATCH", `${base}/tests/${encodeURIComponent(input.test_ref)}`, {
          test: input.test,
        });
        return { agent_slug: slug, updated: result.test };
      }
      case "remove_test": {
        if (!input.test_ref) throw new Error("agent_eval: remove_test needs `test_ref`.");
        const result = await admin(env, "DELETE", `${base}/tests/${encodeURIComponent(input.test_ref)}`);
        return { agent_slug: slug, removed: result.test };
      }
      case "run": {
        if (callerSlug && callerSlug === slug) {
          throw new Error("agent_eval: an agent cannot evaluate itself. Ask the person to run this from another Agent Manager.");
        }
        if (!actingUserId) throw new Error("agent_eval: a run needs to know who it runs as, and this conversation has no person.");
        const result = await admin(env, "POST", `${base}/runs`, {
          user_id: actingUserId,
          user_email: actingEmail ?? null,
          trials: input.trials ?? 1,
          block_unmocked_tools: input.block_unmocked_tools === true,
          ...(input.models ? { models: input.models } : {}),
          judge_model: input.judge_model ?? null,
          caller_agent_slug: callerSlug,
          locale: (reader?.get?.("locale") as string | undefined) ?? null,
          label: input.label ?? null,
        });
        return {
          agent_slug: slug,
          ...result,
          next: "Poll agent_eval run_result with each returned run_id every ~30 s until status is 'completed', 'failed' or 'interrupted'.",
        };
      }
      case "runs": {
        const result = await admin(env, "GET", `${base}/runs`);
        return { agent_slug: slug, runs: result.runs ?? [] };
      }
      case "run_result": {
        if (!input.run_id) throw new Error("agent_eval: run_result needs `run_id`.");
        const result = await admin(env, "GET", `${base}/runs/${encodeURIComponent(input.run_id)}`);
        const run = (result.run ?? null) as Record<string, unknown> | null;
        if (!run) throw new Error(`agent_eval: no run '${input.run_id}' for '${slug}'.`);
        if (run.run_by !== actingUserId) {
          // Replies and reasons were produced with another person's access.
          const { results: _hidden, ...summary } = run;
          return {
            agent_slug: slug,
            run: summary,
            note: "This run was started by someone else, so only its totals are shown. Start your own run to see each test's reply.",
          };
        }
        return { agent_slug: slug, run: compactRun(run) };
      }
    }
  },
});

const PROMPT_PREVIEW_CHARS = 200;
const MAX_FAILING_SHOWN = 30;

/** A test as the list shows it: the prompt cut short, fake results by tool name only. */
export function compactTest(test: Record<string, unknown>): Record<string, unknown> {
  const prompt = typeof test.prompt === "string" ? test.prompt : "";
  const mocks = Array.isArray(test.tool_mocks) ? (test.tool_mocks as Array<{ tool?: unknown }>) : [];
  return {
    id: test.id,
    name: test.name,
    prompt: prompt.length > PROMPT_PREVIEW_CHARS ? `${prompt.slice(0, PROMPT_PREVIEW_CHARS)}…` : prompt,
    must: test.must,
    must_not: test.must_not,
    tools_called: test.tools_called,
    tools_not_called: test.tools_not_called,
    ...(mocks.length > 0 ? { fake_results_for: mocks.map((m) => m.tool) } : {}),
    source: test.source,
  };
}

type RunOutcome = { passed?: boolean; [field: string]: unknown };
type RunResultRow = {
  test_name?: unknown;
  passed_all_trials?: boolean;
  trials_passed?: unknown;
  trials_run?: unknown;
  outcomes?: RunOutcome[];
};

/**
 * One run as the chat sees it: passing tests by name, failing ones with only
 * their failed trials' reasons and replies — a 100-test, 3-trial run would
 * otherwise flood the conversation. Pure; pinned by evals.test.ts.
 */
export function compactRun(run: Record<string, unknown>): Record<string, unknown> {
  const { results, ...summary } = run;
  const rows = Array.isArray(results) ? (results as RunResultRow[]) : [];
  const failing = rows.filter((r) => !r.passed_all_trials);
  return {
    ...summary,
    passed_tests: rows.filter((r) => r.passed_all_trials).map((r) => r.test_name),
    failing_tests: failing.slice(0, MAX_FAILING_SHOWN).map((r) => ({
      test_name: r.test_name,
      trials_passed: r.trials_passed,
      trials_run: r.trials_run,
      failed_trials: (r.outcomes ?? [])
        .filter((o) => !o.passed)
        .map(({ passed: _passed, test_id: _id, test_name: _name, ...rest }) => rest),
    })),
    ...(failing.length > MAX_FAILING_SHOWN
      ? { more_failing: failing.length - MAX_FAILING_SHOWN }
      : {}),
  };
}
