import type { EvalRun, EvalRunDetail } from "./types";

/** Exact allowlist: never turn a client-provided path into an arbitrary admin request. */
export function evalOperation(
  method: string,
  path: string[],
): {
  edit: boolean;
  start: boolean;
  conversation?: boolean;
  cancel?: boolean;
} | null {
  if (
    path.length < 1 ||
    path.length > 4 ||
    path.some((part) => !/^[a-zA-Z0-9_-]{1,128}$/.test(part))
  )
    return null;
  if (
    method === "POST" &&
    path.length === 3 &&
    path[0] === "runs" &&
    path[2] === "cancel"
  )
    return { edit: false, start: false, cancel: true };
  if (path.length > 2) {
    return method === "GET" &&
      path.length === 4 &&
      path[0] === "runs" &&
      path[2] === "conversation"
      ? { edit: false, start: false, conversation: true }
      : null;
  }
  const [kind] = path;
  if (kind === "tests") {
    if (method === "GET" && path.length === 1)
      return { edit: false, start: false };
    if (
      (method === "POST" && path.length === 1) ||
      (["PATCH", "DELETE"].includes(method) && path.length === 2)
    )
      return { edit: true, start: false };
  }
  if (kind === "runs") {
    if (method === "GET") return { edit: false, start: false };
    if (method === "POST" && path.length === 1)
      return { edit: false, start: true };
  }
  return null;
}

/** Explicit projection also prevents future detail fields leaking into summaries. */
export function runSummary(run: EvalRun): EvalRun {
  return {
    run_id: run.run_id,
    agent_slug: run.agent_slug,
    run_by: run.run_by,
    status: run.status,
    started_at: run.started_at,
    completed_at: run.completed_at,
    agent_version: run.agent_version,
    trials: run.trials,
    trials_done: run.trials_done,
    judge_model: run.judge_model,
    block_unmocked_tools: run.block_unmocked_tools,
    label: run.label,
    candidate_model: run.candidate_model ?? null,
    comparison_id: run.comparison_id ?? null,
    suite_version: run.suite_version ?? null,
    execution_mode: run.execution_mode === "real" ? "real" : "test",
    duration_ms: run.duration_ms,
    input_tokens: run.input_tokens ?? null,
    output_tokens: run.output_tokens ?? null,
    tests: run.tests,
    passed_all_trials: run.passed_all_trials,
    trial_pass_rate: run.trial_pass_rate,
  };
}
export function visibleRun(run: EvalRunDetail, userId: string): EvalRunDetail {
  const ownsRun = run.run_by === userId;
  return {
    ...runSummary(run),
    details_visible: ownsRun,
    ...(ownsRun ? { results: run.results ?? [] } : {}),
  };
}

export function runRequest(
  body: Record<string, unknown>,
  person: { userId: string; userEmail: string | null },
  agentSlug: string,
) {
  if (body.trials !== 1 && body.trials !== 3)
    throw new Error("Choose 1 or 3 tries.");
  // Same rule as the agent computer's EVAL_MODEL_PATTERN (evals.ts): a
  // provider's own id, or an OpenRouter one with an optional `@provider` pin.
  const modelPattern =
    /^(?:(?:codex|openai|anthropic|google|xai|deepseek|mistral|groq)\/[a-zA-Z0-9][a-zA-Z0-9._:-]{0,120}|openrouter\/[a-z0-9][a-z0-9._-]{0,60}\/[a-zA-Z0-9][a-zA-Z0-9._:-]{0,120}(?:@[a-z0-9][a-z0-9._/-]{0,60})?)$/;
  if (
    !Array.isArray(body.models) ||
    body.models.length < 1 ||
    body.models.length > 3 ||
    body.models.some((m) => typeof m !== "string" || !modelPattern.test(m))
  )
    throw new Error("Choose between 1 and 3 models.");
  if (
    typeof body.judge_model !== "string" ||
    !modelPattern.test(body.judge_model)
  )
    throw new Error("Choose a judge model.");
  // Real actions run under the authenticated person; no client-supplied identity survives.
  return {
    trials: body.trials,
    user_id: person.userId,
    user_email: person.userEmail,
    caller_agent_slug: agentSlug,
    block_unmocked_tools: false,
    models: [...new Set(body.models as string[])],
    judge_model: body.judge_model,
    locale: ["en", "ja", "zh-CN"].includes(String(body.locale))
      ? body.locale
      : "en",
    label:
      typeof body.label === "string" ? body.label.trim().slice(0, 80) : null,
  };
}

/** A thread is readable only through its owning evaluation, never by a client-supplied id alone. */
export function canReadEvalConversation(
  run: EvalRunDetail,
  userId: string,
  threadId: string,
): boolean {
  return (
    run.run_by === userId &&
    !!run.results?.some((result) =>
      result.outcomes.some((outcome) => outcome.thread_id === threadId),
    )
  );
}
export function evalConversationMessages(
  input: unknown,
): { role: "user" | "assistant"; text: string }[] {
  if (!Array.isArray(input)) return [];
  return input.flatMap((message: Record<string, unknown>) => {
    if (!message || (message.role !== "user" && message.role !== "assistant"))
      return [];
    const content = message.content;
    const parts =
      content && typeof content === "object" && "parts" in content
        ? content.parts
        : content;
    const text =
      typeof content === "string"
        ? content
        : Array.isArray(parts)
          ? parts
              .filter(
                (part) =>
                  part?.type === "text" && typeof part.text === "string",
              )
              .map((part) => part.text)
              .join("\n")
          : "";
    return text.trim() ? [{ role: message.role, text }] : [];
  });
}
