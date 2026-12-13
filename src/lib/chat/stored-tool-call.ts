import "server-only";

import { isRecord, stringField } from "@/lib/chat/stored-message-parts";

/**
 * A tool call as chat hydration reports it, read out of a stored Mastra
 * message part. Shared by the session messages route (full transcript
 * hydration); extracted here so the status classification is testable.
 */
export type StoredToolCall = {
  toolCallId: string;
  name: string;
  status: "running" | "ok" | "err";
  input?: unknown;
  output?: unknown;
  error?: string;
};

/**
 * Mastra stores a failed tool call EXPLICITLY: the invocation's `state` is
 * `output-error` (declines are `output-denied`) and the message lives in
 * `errorText`/`error`. A successful call's `result`/`output` is the tool's
 * own return value and is never the place to go looking for a failure —
 * plenty of tools succeed with a plain string, or with shapes like
 * `{status: "ok", message: "…"}`, and reading those as errors is exactly
 * the "the tool shows as failed even though everything worked" bug: the
 * bogus `err` copy then outranks the live stream's `ok` copy in the
 * client's tool-card dedupe, and an approval card linked to the call flips
 * to "rejected". Content-shaped failure detection stays where it always
 * was — the tool card's display heuristics — not here.
 */
export function toolCallFromPart(part: Record<string, unknown>): StoredToolCall | null {
  const type = stringField(part.type);
  const raw =
    type === "tool-invocation" && isRecord(part.toolInvocation)
      ? part.toolInvocation
      : type?.startsWith("tool-")
        ? part
        : null;
  if (!raw) return null;
  const toolCallId = stringField(raw.toolCallId);
  if (!toolCallId) return null;
  const state = stringField(raw.state);
  const output = raw.result ?? raw.output;
  const settled = state === "result" || state === "output-available" || output !== undefined;
  const stateIsError =
    state === "output-error" || state === "error" || state === "output-denied";
  const explicitError = raw.error ?? raw.errorText;
  const error = stateIsError
    ? (extractToolErrorMessage(explicitError) ??
      extractToolErrorMessage(output) ??
      (state === "output-denied" ? "The tool call was declined." : "Tool failed."))
    : extractToolErrorMessage(explicitError);
  return {
    toolCallId,
    name:
      stringField(raw.toolName) ??
      (type?.startsWith("tool-") ? type.slice("tool-".length) : null) ??
      "workspace_tool",
    status: error ? "err" : settled ? "ok" : "running",
    input: raw.args ?? raw.input,
    output: settled ? (output ?? null) : undefined,
    error: error ?? undefined,
  };
}

export function extractToolErrorMessage(value: unknown): string | null {
  if (typeof value === "string") return value.length > 0 ? value : null;
  if (!isRecord(value)) return null;
  const direct =
    stringField(value.message) ??
    stringField(value.errorText) ??
    stringField(value.errorMessage) ??
    stringField(value.detail);
  if (direct) return direct;
  const error = value.error;
  if (typeof error === "string") return error.length > 0 ? error : null;
  if (isRecord(error)) {
    return (
      stringField(error.message) ??
      stringField(error.error) ??
      stringField(error.errorMessage) ??
      stringField(error.detail)
    );
  }
  return null;
}
