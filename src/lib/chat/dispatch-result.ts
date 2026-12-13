import {
  parseDispatchProgress,
  type DispatchProgress,
} from "./dispatch-progress";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

type DispatchRunStatus =
  | "queued"
  | "running"
  | "waiting_approval"
  | "succeeded"
  | "failed"
  | "cancelled";

const DISPATCH_RUN_STATUSES = new Set<string>([
  "queued",
  "running",
  "waiting_approval",
  "succeeded",
  "failed",
  "cancelled",
]);

export type DispatchResult = {
  progress?: DispatchProgress | null;
  agent: string | null;
  status: DispatchRunStatus | null;
  resultText: string | null;
  error: string | null;
};

/**
 * The tool output, from whichever shape the renderer receives: the output
 * object's JSON, an AI-SDK `{ value: {...} }` envelope of it, or — when the
 * tool threw — plain prose ("agent_run: …"), which reads as a failure.
 */
export function parseDispatchResult(
  result: string | undefined,
): DispatchResult | null {
  const text = result?.trim();
  if (!text) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { agent: null, status: "failed", resultText: null, error: text };
  }
  if (
    isPlainObject(value) &&
    !("status" in value) &&
    isPlainObject(value.value)
  ) {
    value = value.value;
  }
  if (!isPlainObject(value)) {
    return { agent: null, status: "failed", resultText: null, error: text };
  }
  const status =
    typeof value.status === "string" && DISPATCH_RUN_STATUSES.has(value.status)
      ? (value.status as DispatchRunStatus)
      : null;
  const resultText =
    typeof value.result_text === "string" && value.result_text.trim().length > 0
      ? value.result_text
      : null;
  const error =
    typeof value.error === "string" && value.error.trim().length > 0
      ? value.error
      : null;
  return {
    agent: typeof value.agent === "string" && value.agent ? value.agent : null,
    status,
    resultText,
    error,
    progress: parseDispatchProgress(value.progress),
  };
}
