import { join } from "node:path";
import { RequestContext } from "@mastra/core/request-context";

import type { RuntimeState } from "./agents.js";
import type { BackgroundRunRecord, BackgroundRunStatus } from "./background-runs-types.js";

// Stateless helpers + path/locator + body-parsing for the background-run
// subsystem. Extracted verbatim from background-runs.ts (no behavior change).

export function triggerBackgroundRunner(state: RuntimeState): void {
  void fetch(`http://127.0.0.1:${state.env.port}/admin/background-runs/drain`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Mastra-Auth": state.env.gatewaySecret,
    },
    body: "{}",
  }).catch((error) => {
    logBackgroundRun("error", "runner trigger failed", { error: errorMessage(error) });
  });
}

export function parseEnqueueBody(value: unknown):
  | {
      ok: true;
      runId?: string;
      controlRunId?: string;
      agentSlug: string;
      messages: unknown;
      options: BackgroundRunRecord["options"];
    }
  | { ok: false; error: string } {
  if (!isRecord(value)) return { ok: false, error: "invalid JSON body" };
  const agentSlug = stringValue(value.agentSlug);
  if (!agentSlug) return { ok: false, error: "agentSlug is required" };
  const messages = value.messages;
  if (messages === undefined) return { ok: false, error: "messages is required" };
  const rawOptions = isRecord(value.options) ? value.options : {};
  const options: BackgroundRunRecord["options"] = {
    memory: rawOptions.memory,
    requestContext: isRecord(rawOptions.requestContext) ? rawOptions.requestContext : undefined,
    runtimeContext: isRecord(rawOptions.runtimeContext) ? rawOptions.runtimeContext : undefined,
  };
  return {
    ok: true,
    runId: stringValue(value.runId) ?? undefined,
    controlRunId: stringValue(value.controlRunId) ?? undefined,
    agentSlug,
    messages,
    options,
  };
}

export function frameFromChunk(value: unknown): string {
  return `data: ${JSON.stringify(value)}\n\n`;
}

export function normalizeEventPayload(payload: string, seq: number): string {
  const normalized = payload.endsWith("\n\n") ? payload : `${payload.replace(/\n*$/, "")}\n\n`;
  return `event: run-event\ndata: ${JSON.stringify({ seq })}\n\n${normalized}`;
}

/**
 * The agent-stream frame types inside one stored event's payload.
 *
 * A payload is the normalized SSE text: a `data: {"seq":N}` marker followed by
 * the frame(s) this event carried. Only the frames are of interest, so the seq
 * marker is skipped and anything unparseable is ignored — a half-written
 * trailing line must never make a read fail.
 *
 * This exists so a reader can ask for the few frame types it renders instead of
 * the whole log: a run's `tool-result` and `step-start` frames carry entire tool
 * outputs and request bodies, which dwarf everything a progress view shows.
 */
export function frameTypesOfPayload(payload: string): string[] {
  return framesOfPayload(payload)
    .map(chunkTypeFromValue)
    .filter((type): type is string => type !== null);
}

/** The agent-stream frames inside one stored event's payload, parsed. */
export function framesOfPayload(payload: string): unknown[] {
  const frames: unknown[] = [];
  for (const line of payload.split("\n")) {
    if (!line.startsWith("data: ")) continue;
    const body = line.slice(6).trim();
    if (!body || body.startsWith('{"seq":')) continue;
    try {
      frames.push(JSON.parse(body));
    } catch {
      // Not a frame we can read — treat the event as untyped, not as an error.
    }
  }
  return frames;
}

/** requestContext key that marks a run as one attempt of an agent evaluation. */
export const EVAL_RUN_ID_CONTEXT_KEY = "eval_run_id";

/**
 * A test of an agent, run the way a real message runs. Its failure is the
 * test's result to report, not an incident on this agent computer.
 */
export function isEvalBackgroundRun(run: BackgroundRunRecord): boolean {
  return typeof run.options.requestContext?.[EVAL_RUN_ID_CONTEXT_KEY] === "string";
}

export function chunkTypeFromValue(value: unknown): string | null {
  if (!isRecord(value)) return null;
  return typeof value.type === "string" ? value.type : null;
}

export function toRequestContext(values: Record<string, unknown>): RequestContext {
  const context = new RequestContext();
  for (const [key, value] of Object.entries(values)) context.set(key, value);
  return context;
}

export function backgroundRunLockKey(run: BackgroundRunRecord): string | null {
  const memory = isRecord(run.options.memory) ? run.options.memory : null;
  const requestContext = isRecord(run.options.requestContext) ? run.options.requestContext : null;
  const runtimeContext = isRecord(run.options.runtimeContext) ? run.options.runtimeContext : null;
  const thread =
    stringValue(memory?.thread) ??
    stringValue(requestContext?.thread_id) ??
    stringValue(requestContext?.threadId) ??
    stringValue(requestContext?.session_id) ??
    stringValue(requestContext?.sessionId) ??
    stringValue(runtimeContext?.thread_id) ??
    stringValue(runtimeContext?.threadId) ??
    stringValue(runtimeContext?.session_id) ??
    stringValue(runtimeContext?.sessionId);
  if (thread) return `thread:${thread}`;
  return null;
}

export function backgroundRunsDir(state: RuntimeState): string {
  return join(state.env.root, "data", "background-runs");
}

export function backgroundRunPath(state: RuntimeState, runId: string): string {
  return join(backgroundRunsDir(state), `${safeRunId(runId)}.json`);
}

export function backgroundRunEventsDir(state: RuntimeState): string {
  return join(state.env.root, "data", "background-run-events");
}

export function backgroundRunEventPath(state: RuntimeState, runId: string): string {
  return join(backgroundRunEventsDir(state), `${safeRunId(runId)}.ndjson`);
}

export function safeRunId(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 160) || "unknown";
}

export function numberFromQuery(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function numberFromEnv(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export type QueuedRunExpiryInput = {
  /** `run.createdAt` in epoch ms. */
  createdAtMs: number;
  nowMs: number;
  /** Another run on the same chat holds the per-thread lock right now. */
  threadLockHeld: boolean;
  /**
   * The last moment (epoch ms) this run was observed waiting on the
   * per-thread lock, or null if it never was. The slot clock starts here,
   * not at `createdAt`, so time spent behind the lock never counts as time
   * spent without a slot.
   */
  lastThreadBlockedAtMs: number | null;
  /** Cap on time spent waiting for a runtime slot with the lock free. */
  slotTimeoutMs: number;
  /** Cap on total age while the per-thread lock is held. */
  threadWaitTimeoutMs: number;
};

export type QueuedRunExpiry = {
  kind: "slot" | "thread";
  waitedSeconds: number;
  /** The `lastError` the run is failed with. */
  message: string;
};

/**
 * Whether a queued run has waited too long, and on which clock.
 *
 * A queued run waits for one of two different things, and only one of them
 * deserves a short fuse. Waiting for a *runtime slot* (the concurrency /
 * memory gate) is a capacity signal: a couple of minutes is plenty, and
 * failing fast tells the sender the box is saturated. Waiting for the
 * *per-thread lock* is the ordinary case of a follow-up sent while the
 * agent is still replying on that chat: the run is not starved, it is
 * queued behind work that is bounded by the previous run itself (which the
 * user can Stop). Before this split, every follow-up on a chat whose reply
 * ran longer than the slot timeout died — and its text and attachments went
 * with it (2026-09-07: a 5-PDF follow-up behind a 27-minute
 * OCR run failed at 120 s and was never seen by the agent). The thread wait
 * keeps a long ceiling only as a backstop against a zombie holding the lock.
 *
 * The slot clock restarts at the last moment the run was seen blocked by
 * the lock: measured from `createdAt`, a follow-up that waited out a long
 * reply would be overdue the moment the lock freed, and fail on the first
 * pass that had no room for it.
 *
 * The scheduler only judges runs a selection pass left waiting
 * (`selectRunnableBackgroundRuns`): a run that can start, starts, however
 * long it waited.
 */
export function queuedRunExpiry(input: QueuedRunExpiryInput): QueuedRunExpiry | null {
  if (input.threadLockHeld) {
    if (!Number.isFinite(input.threadWaitTimeoutMs)) return null;
    const ageMs = input.nowMs - input.createdAtMs;
    if (!Number.isFinite(ageMs) || ageMs <= input.threadWaitTimeoutMs) return null;
    const waitedSeconds = Math.round(ageMs / 1000);
    return {
      kind: "thread",
      waitedSeconds,
      message: `queue_timeout: waited ${waitedSeconds}s for the previous reply on this chat to finish`,
    };
  }
  if (!Number.isFinite(input.slotTimeoutMs)) return null;
  const sinceMs = Math.max(input.createdAtMs, input.lastThreadBlockedAtMs ?? Number.NEGATIVE_INFINITY);
  const waitedMs = input.nowMs - sinceMs;
  if (!Number.isFinite(waitedMs) || waitedMs <= input.slotTimeoutMs) return null;
  const waitedSeconds = Math.round(waitedMs / 1000);
  return {
    kind: "slot",
    waitedSeconds,
    message: `queue_timeout: waited ${waitedSeconds}s without a runtime slot`,
  };
}

/**
 * `Infinity` survives `JSON.stringify` as `null`, which is confusing in
 * `/admin/background-runs/drain` responses. Translate to `null` explicitly
 * so the operator sees "no cap" rather than a stringification artifact.
 */
export function jsonSafeConcurrency(value: number): number | null {
  return Number.isFinite(value) ? value : null;
}

export function boolFromEnv(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return /^(1|true|yes|on)$/i.test(value);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function isTerminalStatus(status: BackgroundRunStatus): boolean {
  return status === "succeeded" || status === "failed" || status === "cancelled";
}

export function extractStreamJsonObjects(chunk: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const rawLine of chunk.split(/\r?\n/)) {
    let line = rawLine.trimEnd();
    if (!line || line.startsWith(":") || line.startsWith("event:")) continue;
    if (line.startsWith("data:")) line = line.slice("data:".length).trimStart();
    if (!line || line === "[DONE]") continue;

    const dataStreamMatch = /^([0-9a-zA-Z]):(.*)$/.exec(line);
    if (dataStreamMatch) {
      const payloadText = dataStreamMatch[2] ?? "";
      const parsed = parseJsonRecord(payloadText);
      if (parsed) out.push(parsed);
      continue;
    }

    const parsed = parseJsonRecord(line);
    if (parsed) out.push(parsed);
  }
  return out;
}

export function parseJsonRecord(value: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(value) as unknown;
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function logBackgroundRun(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown>): void {
  console[level === "error" ? "error" : "log"](
    JSON.stringify({ level, msg, ...extra }),
  );
}

/**
 * AbortError detection across Node, undici, and Mastra/AI SDK error shapes.
 *
 * - Node 18+ + WHATWG fetch throw `DOMException` with `name === "AbortError"`.
 * - Some internals surface `code === "ABORT_ERR"`.
 * - AI SDK v5 (used by Mastra) wraps abort signals as `AbortError` on the
 *   returned stream, which we see here as a plain Error with the same name.
 */
export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: unknown; code?: unknown };
  return e.name === "AbortError" || e.code === "ABORT_ERR";
}
