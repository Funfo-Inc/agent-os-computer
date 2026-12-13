/**
 * Trim step-boundary stream chunks before they reach the run-event log.
 *
 * **Why.** Every chunk off an agent stream is persisted verbatim to
 * `data/background-run-events/<runId>.ndjson` and byte-forwarded to the
 * control plane. Mastra's step-boundary chunks re-serialize state that grows
 * with the conversation, so a busy agent turns them into monsters. Measured
 * on one agent computer (2026-08-31, one `step-finish` of an ordinary chat
 * run — 11.8 MB on one NDJSON line):
 *
 * ```
 *   payload.output.steps          9.6 MB   every PRIOR step replayed, each ~550 KB
 *   payload.messages              726 KB   the full conversation, again
 *   payload.metadata.request      579 KB   the raw provider request body
 *                                          (system prompt + messages + tool defs)
 *   payload.response              143 KB   this step's messages + uiMessages
 *   payload.metadata.headers        ~1 KB  raw provider HTTP headers, set-cookie included
 * ```
 *
 * `output.steps` makes the lane quadratic: step N carries steps 0..N-1, so a
 * 16-step run writes ~150 MB of NDJSON. ~35 such runs pushed the DuckDB
 * observability store past its budget the same day (see
 * observability-reopen.ts for how that ends).
 *
 * **Why dropping these is safe.** No consumer reads step-boundary internals:
 * the chat fold, the reconnect snapshot, the reconcile summarizer and the approval scrapers between them consume
 * `text-*`, `tool-*`, `reasoning-*`, approval frames, `error` and `status` —
 * `step-start` / `step-finish` / `finish` internals are rendered by nothing
 * (verified consumer-by-consumer, 2026-08-31). Everything dropped here is a
 * re-serialization of state that persists elsewhere: messages live in thread
 * memory, tool payloads in their own `tool-*` frames, the system prompt in
 * the agent version. What step frames uniquely carry — usage, finishReason,
 * stepResult, model id — is kept.
 *
 * The `headers` drop is also hygiene: provider responses carry `set-cookie`,
 * and a credential does not belong in a log file whose retention is measured
 * in years.
 *
 * **`step-start` carries the request at `payload.request`** (core 1.75), not
 * under `metadata`, so the drops above missed it. Measured on one computer
 * (2026-11-12): a thread whose history held 16 page images a tool had read
 * sent a 41 MB request on every step, and every `step-start` wrote all of it
 * to the log again: 460 MB for an 11-step run. Reading that log back in one
 * piece is what took the agent computer down.
 *
 * Sizes in the `funfoTrimmed` marker are counted by walking the value, not by
 * serializing it: serializing a 41 MB request to learn how big it was made
 * one more 41 MB copy on every step.
 *
 * **Tool frames lose a file's bytes, and nothing else.** A tool that reads a
 * picture returns it as base64 in its result, with a second copy for the model
 * beside it, so one `tool-result` for a 2.9 MB page was a 7.7 MB event, and a
 * turn that read 16 pages wrote a 175 MB log made of almost nothing else.
 * Fetching that log whole still ran the runtime out of memory after the
 * request bodies above were gone. The chat prints a tool result as text, so
 * the bytes were megabytes of base64 in a scroll box. They are replaced by a
 * short note (`inline-binary.ts`); the tool's text, its arguments and every
 * other field stay, because tool output is the evidence a run log exists for.
 * The one tool whose card draws from the bytes, the screenshot when its upload
 * failed, keeps one small picture (`inlineBinaryLimitsFor`).
 */
import { isRecord } from "./background-runs-util.js";
import {
  inlineBinaryLimitsFor,
  newInlineBinaryTally,
  withoutInlineBinary,
} from "./inline-binary.js";

/** Chunk types whose payloads carry the step-boundary re-serializations. */
const STEP_BOUNDARY_TYPES = new Set(["step-start", "step-finish", "finish"]);

/** `payload.metadata` keys that are dropped outright. */
const METADATA_DROPS = ["request", "headers"] as const;

/** `payload.response` keys that are dropped outright. */
const RESPONSE_DROPS = ["messages", "uiMessages"] as const;

const SIZE_WALK_MAX_DEPTH = 64;

/**
 * About how many characters a value would take serialized, counted without
 * building the string. Close enough for a "what was removed" note; quoting and
 * escaping are not counted. Each object is counted once, so a value that
 * refers to itself or shares a part still ends.
 */
function approxChars(value: unknown, depth = 0, seen = new WeakSet<object>()): number {
  if (typeof value === "string") return value.length;
  if (typeof value === "number" || typeof value === "boolean") return String(value).length;
  if (value === null || typeof value !== "object" || depth > SIZE_WALK_MAX_DEPTH) return 0;
  if (value instanceof Uint8Array) return value.byteLength;
  if (seen.has(value)) return 0;
  seen.add(value);
  let total = 0;
  if (Array.isArray(value)) {
    for (const entry of value) total += approxChars(entry, depth + 1, seen);
    return total;
  }
  for (const key in value as Record<string, unknown>) {
    total += key.length + approxChars((value as Record<string, unknown>)[key], depth + 1, seen);
  }
  return total;
}

function isEmptyRecord(value: unknown): boolean {
  return isRecord(value) && Object.keys(value).length === 0;
}

/**
 * Returns the chunk with step-boundary bulk and inline file bytes removed, or
 * the SAME reference when there is nothing to trim (the hot path — text
 * deltas and ordinary tool frames pass through untouched). Never mutates the
 * input: the caller keeps using the original chunk for control flow, and
 * Mastra may share sub-objects with its own accumulating state.
 *
 * A `funfoTrimmed` marker records what was removed and how big it was, so a
 * log reader sees "trimmed 9.6 MB of replayed steps" instead of wondering
 * where the fields went.
 */
export function trimRunStreamChunk(value: unknown): unknown {
  if (!isRecord(value) || typeof value.type !== "string") return value;
  if (value.type.startsWith("tool-")) return trimToolFrame(value);
  if (!STEP_BOUNDARY_TYPES.has(value.type)) return value;
  return trimStepBoundary(value);
}

/** A tool frame without the file bytes its arguments or result carry. */
function trimToolFrame(value: Record<string, unknown>): unknown {
  const payload = value.payload;
  if (!isRecord(payload)) return value;
  const tally = newInlineBinaryTally();
  const trimmed = withoutInlineBinary(payload, inlineBinaryLimitsFor(payload.toolName), tally);
  if (trimmed === payload) return value;
  return {
    ...value,
    payload: {
      ...trimmed,
      funfoTrimmed: {
        inlineBinaryCount: tally.omittedCount,
        inlineBinaryChars: tally.omittedChars,
      },
    },
  };
}

function trimStepBoundary(value: Record<string, unknown>): unknown {
  const payload = value.payload;
  if (!isRecord(payload)) return value;

  const trimmedNotes: Record<string, number> = {};
  const patch: Record<string, unknown> = {};

  if (isRecord(payload.metadata)) {
    const metadata = { ...payload.metadata };
    let changed = false;
    for (const key of METADATA_DROPS) {
      if (metadata[key] === undefined) continue;
      trimmedNotes[`metadata.${key}Chars`] = approxChars(metadata[key]);
      delete metadata[key];
      changed = true;
    }
    if (changed) patch.metadata = metadata;
  }

  // `step-start` carries the raw provider request here. `{}` is what core
  // itself sends when a provider reports no request.
  if (payload.request !== undefined && payload.request !== null && !isEmptyRecord(payload.request)) {
    trimmedNotes.requestChars = approxChars(payload.request);
    patch.request = {};
  }

  if (isRecord(payload.output) && Array.isArray(payload.output.steps) && payload.output.steps.length > 0) {
    trimmedNotes.steps = payload.output.steps.length;
    trimmedNotes.stepsChars = approxChars(payload.output.steps);
    patch.output = { ...payload.output, steps: [] };
  }

  if (payload.messages !== undefined) {
    trimmedNotes.messagesChars = approxChars(payload.messages);
    patch.messages = undefined;
  }

  if (isRecord(payload.response)) {
    const response = { ...payload.response };
    let changed = false;
    for (const key of RESPONSE_DROPS) {
      if (response[key] === undefined) continue;
      trimmedNotes[`response.${key}Chars`] = approxChars(response[key]);
      delete response[key];
      changed = true;
    }
    if (changed) patch.response = response;
  }

  if (Object.keys(trimmedNotes).length === 0) return value;
  return {
    ...value,
    payload: { ...payload, ...patch, funfoTrimmed: trimmedNotes },
  };
}
