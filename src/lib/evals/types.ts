/** Wire shapes shared by the Tests UI and its control-plane gateway. */
export type EvalTest = {
  id: string;
  name: string;
  prompt: string;
  must: string[];
  must_not: string[];
  tools_called: string[];
  tools_not_called: string[];
  tool_mocks?: {
    tool: string;
    args?: Record<string, unknown>;
    output: unknown;
    match_args?: string;
  }[];
  source?: "manual" | "conversation";
  source_thread_id?: string | null;
  notes?: string | null;
};
export type EvalTestDraft = Pick<
  EvalTest,
  "name" | "prompt" | "must" | "must_not"
> &
  Partial<Pick<EvalTest, "source" | "source_thread_id" | "tool_mocks">>;
export type EvalRun = {
  run_id: string;
  agent_slug: string;
  run_by: string | null;
  status: "running" | "completed" | "failed" | "interrupted" | "cancelled";
  started_at: string | null;
  completed_at: string | null;
  agent_version: string | null;
  trials: number;
  trials_done: number;
  judge_model: string | null;
  block_unmocked_tools: boolean;
  label: string | null;
  candidate_model?: string | null;
  comparison_id?: string | null;
  suite_version?: number | null;
  execution_mode?: "real" | "test";
  duration_ms?: number;
  input_tokens?: number | null;
  output_tokens?: number | null;
  tests: number;
  passed_all_trials: number;
  trial_pass_rate: number | null;
};
export type EvalOutcome = {
  test_id: string;
  test_name: string;
  passed: boolean;
  reason: string;
  error: string | null;
  reply_excerpt: string;
  tools_called: string[];
  thread_id: string | null;
  resource_id?: string;
  verdict?: "pass" | "fail" | "review" | "error";
  duration_ms?: number;
  input_tokens?: number | null;
  output_tokens?: number | null;
  criteria?: {
    id: number;
    kind: "must" | "must_not";
    criterion: string;
    critique: string;
    verdict: "pass" | "fail" | "unknown";
  }[];
  evidence?: {
    prompt: string;
    reply: string;
    toolCalls: {
      tool: string;
      args: unknown;
      result?: unknown;
      status: "ok" | "error" | "pending" | "blocked";
      detail?: string;
    }[];
    artifacts?: { path: string; bytes: number; text?: string; note?: string }[];
  };
};
export type EvalRunDetail = EvalRun & {
  details_visible: boolean;
  results?: {
    test_id: string;
    test_name: string;
    passed_all_trials: boolean;
    trials_passed: number;
    trials_run: number;
    outcomes: EvalOutcome[];
  }[];
};
export function runPassRate(run: EvalRun): number | null {
  return run.status === "completed" && run.tests > 0
    ? Math.round((100 * run.passed_all_trials) / run.tests)
    : null;
}
