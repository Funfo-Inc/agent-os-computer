/**
 * Connection-drop retry for one model: when the connection to the provider
 * drops while a reply is streaming (undici's `TypeError: terminated` with a
 * `SocketError: other side closed` cause, an ECONNRESET, a socket hang up),
 * and nothing a reader could see has left this wrapper yet, the same request
 * is re-issued to the same model instead of failing the run.
 *
 * Why here. A drop after the response headers is out of reach of every
 * other retry the runtime has: outbound-retry-fetch.ts only retries before
 * the first response byte (and doesn't list the Codex backend's host);
 * lane-fallback-model.ts swaps models only on capacity errors, and only
 * during the prelude; and Mastra's StreamErrorRetryProcessor is switched off
 * in agents.ts (it replays the step even after content has streamed, and its
 * connection-reset matcher doesn't recognize undici's "terminated" anyway).
 * On 2026-10-13 two Lark runs on codex/gpt-6.1-sol died this way 34 s apart,
 * each on a model call that hadn't streamed anything visible yet. One of them
 * had already run its registration script, so the store never got its
 * confirmation.
 *
 * What "nothing visible" means. Every part is held back here until the first
 * one a reader could see. The prelude (`stream-start`, `response-metadata`)
 * and reasoning without text (`reasoning-start` / `-end`, empty
 * `reasoning-delta`s; Codex reasoning arrives this way) are invisible. A
 * reasoning delta with text, a text or tool part, and any error part other
 * than a connection drop are not. A drop inside that window discards the held
 * parts and starts over, so the retry leaves no trace: no half reply, and no
 * orphaned reasoning item in the stored message. When a visible part arrives,
 * the held parts are released in order and the rest streams through
 * untouched. A drop after that point fails the step as before, because a
 * replay would duplicate what the reader already has. On LINE and Lark the
 * whole turn is then run again (channel-turn-retry.ts).
 *
 * Bounded: one retry per entry in `RECONNECT_DELAYS_MS`, and none once the
 * call is aborted. When they run out, the last attempt's parts and error are
 * surfaced as the provider sent them. A call that rejects with a drop before
 * its stream opens gets the same treatment.
 *
 * Spec-agnostic like lane-fallback-model.ts: mirrors the inner model's
 * `specificationVersion` and only reads a part's `type`, `delta` and `error`.
 * `doGenerate` passes straight through. Every retry is logged as
 * `[stream-reconnect]`.
 */
import { type LaneLanguageModel, pause, resume } from "./lane-fallback-model.js";
import { isConnectionDrop } from "./model-availability.js";

// Internal, spec-agnostic view of a model: only what the wrapper touches.
type StreamPart = { type: string; delta?: unknown; error?: unknown; [field: string]: unknown };
type StreamResult = { stream: ReadableStream<StreamPart> };
type CallOptions = { abortSignal?: AbortSignal };
type AnyModel = {
  specificationVersion: string;
  provider: string;
  modelId: string;
  supportedUrls: unknown;
  doGenerate(options: CallOptions): PromiseLike<unknown>;
  doStream(options: CallOptions): PromiseLike<unknown>;
};
type ReadResult = Awaited<ReturnType<ReadableStreamDefaultReader<StreamPart>["read"]>>;

/** The wait before each retry; its length is the retry budget. */
export const RECONNECT_DELAYS_MS: readonly number[] = [1_000, 3_000];

/** Parts that never show a reader anything, whatever they carry. */
const SILENT_PARTS = new Set(["stream-start", "response-metadata", "reasoning-start", "reasoning-end"]);

/** Bound on how deep a `cause` chain is followed. */
const MAX_DEPTH = 6;

function isInvisible(part: StreamPart): boolean {
  if (SILENT_PARTS.has(part.type)) return true;
  return part.type === "reasoning-delta" && (typeof part.delta !== "string" || part.delta === "");
}

function hasStream(result: unknown): result is StreamResult {
  return (
    typeof result === "object" &&
    result !== null &&
    (result as { stream?: unknown }).stream instanceof ReadableStream
  );
}

/** The cause chain on one line, for logs: "terminated ← other side closed (UND_ERR_SOCKET)". */
function describeDrop(error: unknown): string {
  const links: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth <= MAX_DEPTH && typeof current === "object" && current !== null; depth += 1) {
    const { message, code, cause } = current as { message?: unknown; code?: unknown; cause?: unknown };
    const link = [typeof message === "string" ? message : "", typeof code === "string" ? `(${code})` : ""]
      .filter(Boolean)
      .join(" ");
    if (link) links.push(link);
    current = cause;
  }
  return links.join(" ← ") || "unknown error";
}

/** A stream that emits `parts`, then fails with `error`, as the provider's did. */
function failing(parts: StreamPart[], error: unknown): ReadableStream<StreamPart> {
  let index = 0;
  return new ReadableStream<StreamPart>({
    pull(controller) {
      const part = parts[index];
      if (part === undefined) {
        controller.error(error);
        return;
      }
      index += 1;
      controller.enqueue(part);
    },
  });
}

type Opened =
  | { kind: "ok"; result: unknown }
  | {
      kind: "dropped";
      error: unknown;
      /** Hand the failed attempt to the caller exactly as it arrived (throws for a rejected call). */
      surface: () => unknown;
      /** Release the failed attempt before retrying. */
      discard: () => void;
    };

/**
 * Make one call and read it up to the first visible part. `ok` carries a
 * result that replays what was read and continues from there; `dropped`
 * means the connection went before anything visible arrived.
 */
async function open(model: AnyModel, options: CallOptions): Promise<Opened> {
  let result: unknown;
  try {
    result = await model.doStream(options);
  } catch (error) {
    if (!isConnectionDrop(error)) throw error;
    return {
      kind: "dropped",
      error,
      surface: () => {
        throw error;
      },
      discard: () => undefined,
    };
  }
  if (!hasStream(result)) return { kind: "ok", result };
  const opened = result;
  const reader = opened.stream.getReader();
  const held: StreamPart[] = [];
  for (;;) {
    let next: ReadResult;
    try {
      next = await reader.read();
    } catch (error) {
      const replay = { ...opened, stream: failing(held, error) };
      if (!isConnectionDrop(error)) return { kind: "ok", result: replay };
      return { kind: "dropped", error, surface: () => replay, discard: () => undefined };
    }
    if (next.done) return { kind: "ok", result: { ...opened, stream: resume(held, reader, true) } };
    held.push(next.value);
    if (next.value.type === "error" && isConnectionDrop(next.value.error)) {
      return {
        kind: "dropped",
        error: next.value.error,
        surface: () => ({ ...opened, stream: resume(held, reader, false) }),
        discard: () => void reader.cancel().catch(() => undefined),
      };
    }
    if (!isInvisible(next.value)) {
      return { kind: "ok", result: { ...opened, stream: resume(held, reader, false) } };
    }
  }
}

/**
 * Wrap `model` (the catalog id `id`, for logs) so that a connection drop
 * before any visible output re-issues the call. `delaysMs` is a test seam.
 */
export function withStreamReconnect(
  id: string,
  model: LaneLanguageModel,
  delaysMs: readonly number[] = RECONNECT_DELAYS_MS,
): LaneLanguageModel {
  const inner = model as unknown as AnyModel;
  const tag = `[stream-reconnect] model=${id}`;

  async function reconnecting(options: CallOptions): Promise<unknown> {
    for (let retry = 0; ; retry += 1) {
      const opened = await open(inner, options);
      if (opened.kind === "ok") {
        if (retry > 0) console.log(`${tag} recovered on retry ${retry}`);
        return opened.result;
      }
      const delay = delaysMs[retry];
      if (delay === undefined || options.abortSignal?.aborted) {
        if (retry > 0) console.warn(`${tag} still dropping after ${retry} retries (${describeDrop(opened.error)})`);
        return opened.surface();
      }
      console.warn(
        `${tag} connection dropped before any output (${describeDrop(opened.error)}); retry ${retry + 1}/${delaysMs.length} in ${delay}ms`,
      );
      opened.discard();
      await pause(delay, options.abortSignal);
      if (options.abortSignal?.aborted) return opened.surface();
    }
  }

  const wrapper: AnyModel = {
    specificationVersion: inner.specificationVersion,
    provider: inner.provider,
    modelId: inner.modelId,
    get supportedUrls() {
      return inner.supportedUrls;
    },
    doGenerate: (options) => inner.doGenerate(options),
    doStream: (options) => reconnecting(options),
  };
  return wrapper as unknown as LaneLanguageModel;
}
