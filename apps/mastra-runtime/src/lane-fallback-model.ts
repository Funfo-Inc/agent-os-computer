/**
 * Same-lane overload fallback: a model that, when the agent's own model
 * can't take a request, re-issues that request to the next model on the same
 * credential, strongest first (the ladder in model-lanes.ts) — and says so
 * in the reply.
 *
 * Why a model wrapper and not Mastra's fallback list. Mastra's
 * `ModelWithRetries[]` (what the Codex quota fallback uses) advances to the
 * next entry only when a model call THROWS. An overload is just as likely to
 * arrive after the HTTP handshake, as an `error` stream part
 * (`{"type":"error","error":{"code":"server_is_overloaded"}}` from the
 * Responses API, `overloaded_error` from Anthropic) — and on that path Mastra
 * records the error and ends the step without consulting the list. Sitting
 * one layer down, at `doStream`/`doGenerate`, this wrapper sees both shapes:
 * a rejected call, and a stream that carries an availability error before
 * the response has committed to anything. Thinking (`reasoning-*`) and a tool
 * call whose arguments are still arriving (`tool-input-*`; Mastra runs a tool
 * only on the finished `tool-call`) commit to nothing, so the wrapper holds
 * those parts back, up to HOLD_MAX_MS, until the first text, finished tool
 * call or end of the response. An overload inside that window (OpenAI sent
 * one 3.8 s into a step, while gpt-6.1-sol was writing a tool call's
 * arguments, on 2026-10-30) is then invisible: nothing reached the consumer,
 * so the held parts are dropped and the next attempt's stream takes over.
 * Dropping them matters beyond the display: a half-finished reasoning item
 * that got saved would be sent back on the next step, which OpenAI rejects.
 * While it holds, the wrapper shows a placeholder thinking block of its own
 * (heldStream), so the web chat's "Thinking…" still appears, and is timed,
 * from the moment the model starts thinking. Once the response has committed,
 * or has held for HOLD_MAX_MS, its parts stream as they come and later errors
 * pass through untouched, as before: a swap then would repeat what the reader
 * already saw.
 *
 * What counts as "can't take it" is model-availability.ts's call: capacity
 * errors walk the ladder; account errors (usage limit, quota) and everything
 * else surface immediately, so a Codex usage-limit 429 still reaches
 * Mastra's list and the workspace's CODEX_FALLBACK_MODEL, and an auth or
 * request error is never masked by a retry on a different model. A ladder
 * model that fails for any reason is skipped for the next one; when the
 * whole ladder fails, the PRIMARY's error is what surfaces — the message the
 * chat and channel copy already know how to explain.
 *
 * Retrying first. A provider that answers "busy" (overloaded, rate-limited,
 * 5xx) is often fine a second later, so the agent's own model is asked again
 * before the ladder is walked: once per entry in RETRY_DELAYS_MS, after that
 * wait or the provider's own Retry-After when it asks for longer. Asked to
 * wait more than RETRY_AFTER_MAX_MS, the run switches models instead of
 * stalling. A retry that succeeds leaves no trace in the reply. A failure a
 * layer below already retried on the same model goes straight to the ladder
 * instead, so the waits don't multiply: stream-reconnect-model.ts retries a
 * dropped connection on every streaming call, and outbound-retry-fetch.ts
 * retries a streaming request that got no response headers, on the API hosts
 * it covers (PRE_HEADER_RETRIED_MODELS). Everything else is retried here: an
 * HTTP answer of any kind (a 504 from the provider's gateway included), a
 * network failure on the Codex backend, which neither layer covers, and any
 * failure of a non-streaming call. The waits are jittered by RETRY_JITTER, so
 * runs that hit the same overload together don't retry in lockstep. When the
 * retries run out, calls on that model skip them for RETRY_SKIP_MS and switch
 * on the first failure, so a twenty-step run during an outage doesn't wait
 * out the retries on every step. The window is per model and shared by every
 * agent in the process (one agent computer), because an outage hits all the
 * agents on a model at once. The first success on the model ends it early.
 *
 * Telling the reader. A reply that came from a different model than the
 * agent is set to starts with a short note ("Note: The AI model is busy
 * right now, so we've switched to another model to continue."), spliced
 * into the served stream as its own text block right after the prelude and
 * before any content. Text in the reply is the one thing every surface
 * shows — the web chat, Lark/LINE/Slack posts, task run output — and the
 * note reads with the reply, not in some log. It names no model (which one
 * answered is in the `[lane-fallback]` log line). It is written in the
 * reader's language: the one the run already knows when it has one (an HQ
 * turn's or a web chat send's locale, which agents.ts passes as the
 * LOCALE_HEADER model-call header and this wrapper removes before any
 * provider sees it), else the language of
 * the person's latest message (prompt-locale.ts). A run makes one model call per step, so
 * the note is kept to one per thread per NOTICE_REPEAT_MS — a twenty-step
 * run during an outage explains itself once, and the same outage an hour
 * later is announced again. Calls with no thread (none of the agent lanes
 * today) note every time. A customer on a public LINE account gets no note
 * at all (NOTICE_HEADER): they have no use for it, and on LINE it would be
 * the first line of the answer.
 *
 * The wrapper is spec-agnostic: it mirrors the primary's
 * `specificationVersion` (v2 for Mastra's router models, v3 for the Codex
 * provider) and only ever looks at a part's `type` and `error`, which both
 * specs share. Both entry points go through the same routine, because
 * Mastra's router models answer `doGenerate` with a stream-shaped result
 * too, while a raw AI-SDK provider answers with a finished result — that
 * one is passed through, with the note as its first content item. Mastra
 * wraps the object like any resolved AI-SDK model (`resolveModelConfig`
 * keys on `specificationVersion`); it is deliberately NOT an `instanceof
 * ModelRouterLanguageModel`, so Mastra takes the generic path for it
 * exactly as it does for the Codex provider today.
 *
 * Every retry and switch is logged as `[lane-fallback]`. The step's
 * recorded model stays the configured one (Mastra reads `modelId` off the
 * model object before the call), so usage attribution during a failover is
 * by the agent's model, not the one that answered — the log line is the
 * record of which model answered.
 */
import type { MastraModelConfig } from "@mastra/core/llm";

import {
  classifyModelError,
  describeModelError,
  isConnectionDrop,
  isTransportFailure,
  retryAfterMs,
} from "./model-availability.js";
import { type PromptLocale, normalizePromptLocale, promptLocale } from "./prompt-locale.js";

/**
 * A resolved model object Mastra can run — the object members of its model
 * config union (AI-SDK v2/v3 providers and Mastra's own router models), not
 * the string or gateway-config forms.
 */
export type LaneLanguageModel = Extract<MastraModelConfig, { doStream: unknown }>;

/** One rung of the ladder: the catalog id (for logs) and its resolved model. */
export type LaneCandidate = { id: string; model: LaneLanguageModel };

/** How long the same thread goes without repeating the note. */
export const NOTICE_REPEAT_MS = 10 * 60 * 1000;

/** The wait before each retry of the agent's own model; its length is the retry budget. */
export const RETRY_DELAYS_MS: readonly number[] = [1_000, 3_000];
/** The longest provider-requested wait worth sitting out; longer, and the run switches models. */
export const RETRY_AFTER_MAX_MS = 5_000;
/** Once the retries ran out, how long later calls switch on the first failure instead. */
export const RETRY_SKIP_MS = 60 * 1000;
/** Each retry wait is its RETRY_DELAYS_MS entry, up to this fraction shorter or longer. */
export const RETRY_JITTER = 0.25;

/**
 * Catalog ids whose streaming requests go to a host outbound-retry-fetch.ts
 * retries before the response headers (its DEFAULT_LLM_HOSTS: api.openai.com,
 * api.anthropic.com, generativelanguage.googleapis.com). Not the Codex
 * backend. Mirrored here rather than imported, because importing that module
 * patches the global fetch.
 */
const PRE_HEADER_RETRIED_MODELS = /^(openai|anthropic|google)\//i;

/** True when outbound-retry-fetch.ts already retries `modelId`'s streaming requests that got no answer. */
export function preHeaderFailuresRetriedBelow(modelId: string): boolean {
  return process.env.LLM_FETCH_RETRY_DISABLED !== "1" && PRE_HEADER_RETRIED_MODELS.test(modelId);
}

/**
 * The model-call header carrying the reader's language when the run knows it
 * (agents.ts sets it from the run's `locale`). Read and removed here.
 */
export const LOCALE_HEADER = "x-agent-os-locale";

/**
 * The model-call header that keeps the note out of the reply: `off` when the
 * reader is a member of the public on a LINE account (agents.ts), who has no
 * use for which model answered. The switch is still logged. Read and removed
 * here, like LOCALE_HEADER.
 */
export const NOTICE_HEADER = "x-agent-os-lane-notice";

/** The note, in each language a reply can be in. */
export const LANE_FALLBACK_NOTICE: Record<PromptLocale, string> = {
  en: "Note: The AI model is busy right now, so we've switched to another model to continue.",
  ja: "※ AIモデルが混み合っているため、別のモデルに切り替えて処理を続けています。",
  "zh-CN": "注：AI 模型当前繁忙，已切换到其他模型继续处理。",
};

/** The header Mastra sets on every model call made inside a thread. */
const THREAD_HEADER = "x-thread-id";
/** The text-part id of the note, distinct from anything a provider emits. */
const NOTICE_PART_ID = "lane-fallback-notice";

// Internal, spec-agnostic view of a model: only what the wrapper touches.
type StreamPart = { type: string; error?: unknown; [field: string]: unknown };
type StreamResult = { stream: ReadableStream<StreamPart> };
type GenerateResult = { content: unknown[] };
type CallOptions = {
  abortSignal?: AbortSignal;
  headers?: Record<string, string | undefined>;
  prompt?: unknown;
};
type ModelCall = "doStream" | "doGenerate";
type AnyModel = {
  specificationVersion: string;
  provider: string;
  modelId: string;
  supportedUrls: unknown;
  doGenerate(options: CallOptions): PromiseLike<unknown>;
  doStream(options: CallOptions): PromiseLike<unknown>;
};
type Rung = { id: string; model: AnyModel };
type ReadResult = Awaited<ReturnType<ReadableStreamDefaultReader<StreamPart>["read"]>>;

/**
 * Parts that precede any content. While only these have arrived, swapping
 * to another model's stream is invisible to the consumer.
 */
const PRELUDE_PARTS = new Set(["stream-start", "response-metadata"]);

/**
 * Parts of a response that hasn't committed to anything yet: thinking, and a
 * tool call whose arguments are still streaming. Held back (see HOLD_MAX_MS)
 * so an overload among them can still be retried or switched invisibly.
 */
const UNCOMMITTED_PARTS = new Set([
  "reasoning-start",
  "reasoning-delta",
  "reasoning-end",
  "tool-input-start",
  "tool-input-delta",
  "tool-input-end",
  "raw",
]);

/**
 * How long uncommitted parts are held back, from the first one. Past this
 * they stream live, and a later overload passes through as before. Thinking
 * text (models that stream it) reaches the reader at most this much later;
 * "Thinking…" itself shows at once, from the placeholder.
 */
export const HOLD_MAX_MS = 15_000;

/** The parts a held response (see UNCOMMITTED_PARTS) has sent so far, and where its stream stands. */
type Hold = {
  reader: ReadableStreamDefaultReader<StreamPart>;
  /** The prelude, then the held parts. */
  parts: StreamPart[];
  /** A read still outstanding when the hold ended. */
  pending: Promise<ReadResult> | null;
  /** When the hold runs out (epoch ms), set by the first uncommitted part. */
  until: number | null;
  /** The note to put before this response's content, when a fallback gives it. */
  notice: string | null;
};

/** The parts read up to an availability error (ending with it), to re-emit verbatim. */
type Replay = { result: StreamResult; parts: StreamPart[] };

type Opened =
  | { kind: "ok"; result: unknown }
  /** A streaming response that started thinking and hasn't committed yet. */
  | { kind: "held"; result: StreamResult; hold: Hold }
  | {
      kind: "unavailable";
      error: unknown;
      /**
       * When the error arrived as a stream part: the original result and the
       * parts read so far (ending with that error part), so the primary's
       * stream can be re-emitted verbatim if the whole ladder fails.
       */
      replay: Replay | null;
    };

/** One attempt in a call's sequence, and what to do if it ends up serving the reply. */
type Attempt = { opened: Opened; primary: boolean; served: () => void };

/** The id prefix of the placeholder thinking block a held response shows. */
const THINKING_PART_ID = "lane-fallback-thinking";
let thinkingSerial = 0;

function hasStream(result: unknown): result is StreamResult {
  return (
    typeof result === "object" &&
    result !== null &&
    (result as { stream?: unknown }).stream instanceof ReadableStream
  );
}

function hasContent(result: unknown): result is GenerateResult {
  return (
    typeof result === "object" && result !== null && Array.isArray((result as { content?: unknown }).content)
  );
}

/**
 * The sentence the reader sees: in `locale` when the run knows it, else in
 * the language of the person's latest message in `prompt`. Exported for tests.
 */
export function laneFallbackNotice(prompt: unknown, locale?: unknown): string {
  return LANE_FALLBACK_NOTICE[normalizePromptLocale(locale) ?? promptLocale(prompt)];
}

/**
 * Whether a layer under this one already retried `error` on the same model,
 * so retrying here would only multiply the wait: stream-reconnect-model.ts
 * retries a dropped connection on every streaming call, and
 * outbound-retry-fetch.ts retries a streaming request that got no answer on
 * the hosts it covers. Neither retries a non-streaming call or an HTTP answer.
 */
function retriedBelow(error: unknown, call: ModelCall, preHeaderRetried: boolean): boolean {
  if (call !== "doStream") return false;
  if (isConnectionDrop(error)) return true;
  return preHeaderRetried && isTransportFailure(error);
}

/**
 * How long to wait before retry number `retry` (0-based) of the agent's own
 * model after `error`, or null to stop retrying and walk the ladder: the
 * budget is spent, a layer below already retried this failure, or the
 * provider asked for a longer wait than is worth sitting out. `random` (0–1)
 * jitters the wait by up to RETRY_JITTER either way.
 */
function retryWait(
  error: unknown,
  retry: number,
  delays: readonly number[],
  now: number,
  random: number,
): number | null {
  const delay = delays[retry];
  if (delay === undefined) return null;
  const jittered = Math.round(delay * (1 + RETRY_JITTER * (2 * random - 1)));
  const asked = retryAfterMs(error, now);
  if (asked === undefined) return jittered;
  return asked > RETRY_AFTER_MAX_MS ? null : Math.max(jittered, asked);
}

/** Copy of `options` without this wrapper's own headers, and what they said. */
function takeOwnHeaders(options: CallOptions): {
  options: CallOptions;
  locale: string | undefined;
  quiet: boolean;
} {
  const headers = options.headers;
  if (!headers || (!(LOCALE_HEADER in headers) && !(NOTICE_HEADER in headers))) {
    return { options, locale: undefined, quiet: false };
  }
  const { [LOCALE_HEADER]: locale, [NOTICE_HEADER]: notice, ...rest } = headers;
  return { options: { ...options, headers: rest }, locale, quiet: notice === "off" };
}

/** Resolves after `ms`, or as soon as `signal` aborts. */
export function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/** The note as a self-contained text block, for splicing into a stream. */
function noticeParts(text: string): StreamPart[] {
  return [
    { type: "text-start", id: NOTICE_PART_ID },
    { type: "text-delta", id: NOTICE_PART_ID, delta: `${text}\n\n` },
    { type: "text-end", id: NOTICE_PART_ID },
  ];
}

/**
 * Make one call on `model` and look at what comes back. Returns `ok` with
 * the result (a stream-shaped one replays what was read and continues from
 * there, with `notice` spliced in after the prelude; a finished one gets
 * `notice` as its first content item); `held` when a streaming response
 * started with parts that commit to nothing (see UNCOMMITTED_PARTS), so the
 * caller can show it is thinking and keep checking; `unavailable` when the
 * call was rejected, or its stream failed or carried an availability error
 * before the response committed. Any other failure is thrown. A non-streaming
 * call is held to the end here, since nobody watches it live.
 */
async function attempt(
  model: AnyModel,
  call: ModelCall,
  options: CallOptions,
  notice: string | null,
  holdMs: number,
): Promise<Opened> {
  let result: unknown;
  try {
    result = await model[call](options);
  } catch (error) {
    if (classifyModelError(error) === "capacity") return { kind: "unavailable", error, replay: null };
    throw error;
  }
  if (!hasStream(result)) {
    if (notice && hasContent(result)) {
      return { kind: "ok", result: { ...result, content: [{ type: "text", text: `${notice}\n\n` }, ...result.content] } };
    }
    return { kind: "ok", result };
  }
  const hold: Hold = { reader: result.stream.getReader(), parts: [], pending: null, until: null, notice };
  const read = await readHold(hold, holdMs, call === "doStream");
  if (read.kind === "unavailable") {
    return { kind: "unavailable", error: read.error, replay: read.asPart ? { result, parts: hold.parts } : null };
  }
  if (read.kind === "held") return { kind: "held", result, hold };
  return {
    kind: "ok",
    result: { ...result, stream: resume(withNotice(hold.parts, notice), hold.reader, read.exhausted, hold.pending) },
  };
}

/**
 * Read `hold` on until its response commits (a part that is neither prelude
 * nor uncommitted, its end, or the hold running out) or carries an
 * availability error. With `untilHeld`, stop at the first uncommitted part
 * instead (`held`), so the caller can show the reader it is thinking.
 */
async function readHold(
  hold: Hold,
  holdMs: number,
  untilHeld: boolean,
): Promise<{ kind: "committed"; exhausted: boolean } | { kind: "held" } | { kind: "unavailable"; error: unknown; asPart: boolean }> {
  for (;;) {
    hold.pending ??= hold.reader.read();
    let next: ReadResult | null;
    try {
      next = hold.until === null ? await hold.pending : await within(hold.pending, hold.until - Date.now());
    } catch (error) {
      hold.pending = null;
      if (classifyModelError(error) === "capacity") return { kind: "unavailable", error, asPart: false };
      throw error;
    }
    if (next === null) return { kind: "committed", exhausted: false };
    hold.pending = null;
    if (next.done) return { kind: "committed", exhausted: true };
    const part = next.value;
    hold.parts.push(part);
    if (part.type === "error") {
      if (classifyModelError(part.error) === "capacity") {
        void hold.reader.cancel().catch(() => undefined);
        return { kind: "unavailable", error: part.error, asPart: true };
      }
      return { kind: "committed", exhausted: false };
    }
    if (PRELUDE_PARTS.has(part.type)) continue;
    if (!UNCOMMITTED_PARTS.has(part.type)) return { kind: "committed", exhausted: false };
    hold.until ??= Date.now() + holdMs;
    if (untilHeld) return { kind: "held" };
    if (Date.now() >= hold.until) return { kind: "committed", exhausted: false };
  }
}

/** `read`, or null once `ms` pass first (the read stays pending for the caller). */
async function within(read: Promise<ReadResult>, ms: number): Promise<ReadResult | null> {
  if (ms <= 0) return null;
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      read,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** The leading prelude parts of `parts`, and the rest. */
function splitPrelude(parts: StreamPart[]): { prelude: StreamPart[]; rest: StreamPart[] } {
  const at = parts.findIndex((part) => !PRELUDE_PARTS.has(part.type));
  return at === -1 ? { prelude: parts, rest: [] } : { prelude: parts.slice(0, at), rest: parts.slice(at) };
}

/** `parts` with `notice`, when there is one, after the prelude. */
function withNotice(parts: StreamPart[], notice: string | null): StreamPart[] {
  if (!notice) return parts;
  const { prelude, rest } = splitPrelude(parts);
  return [...prelude, ...noticeParts(notice), ...rest];
}

/** A stream that emits `parts`, then everything `reader` still has. */
export function resume(
  parts: StreamPart[],
  reader: ReadableStreamDefaultReader<StreamPart>,
  exhausted: boolean,
  pending: Promise<ReadResult> | null = null,
): ReadableStream<StreamPart> {
  let index = 0;
  let done = exhausted;
  let outstanding = pending;
  return new ReadableStream<StreamPart>({
    async pull(controller) {
      const buffered = parts[index];
      if (buffered !== undefined) {
        index += 1;
        controller.enqueue(buffered);
        return;
      }
      if (done) {
        controller.close();
        return;
      }
      const read = outstanding ?? reader.read();
      outstanding = null;
      const next = await read;
      if (next.done) {
        done = true;
        controller.close();
        return;
      }
      controller.enqueue(next.value);
    },
    cancel(reason) {
      return done ? undefined : reader.cancel(reason);
    },
  });
}

/** A finished stream of exactly `parts`. */
function fromParts(parts: StreamPart[]): ReadableStream<StreamPart> {
  return new ReadableStream<StreamPart>({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
}

/** Everything `reader` still has, starting with a read already in flight. */
async function* remaining(
  reader: ReadableStreamDefaultReader<StreamPart>,
  pending: Promise<ReadResult> | null,
): AsyncGenerator<StreamPart> {
  let next = await (pending ?? reader.read());
  while (!next.done) {
    yield next.value;
    next = await reader.read();
  }
}

/** When each thread was last told, in ms. Bounded, per process. */
type NoticeLedger = Map<string, number>;
const NOTICE_LEDGER_CAP = 2000;

/** Per model id: until when a failing call goes straight to the ladder. Shared by every agent. */
const retriesSkippedUntil = new Map<string, number>();

/**
 * Wrap `primary` so that a capacity failure is retried on it, then
 * re-issued to each of `fallbacks` in turn. With no fallbacks the primary is
 * returned as-is. `now` (the note's repeat window, the retry skip window),
 * `random` (the retry jitter), `retryDelaysMs`, `retrySkips` (the per-model
 * skip windows), `preHeaderRetried` and `holdMs` are test seams.
 */
export function withLaneFallback(config: {
  agentSlug: string;
  primary: LaneCandidate;
  fallbacks: LaneCandidate[];
  now?: () => number;
  random?: () => number;
  retryDelaysMs?: readonly number[];
  retrySkips?: Map<string, number>;
  preHeaderRetried?: boolean;
  holdMs?: number;
}): LaneLanguageModel {
  if (config.fallbacks.length === 0) return config.primary.model;
  const tag = `[lane-fallback] agent=${config.agentSlug}`;
  const now = config.now ?? Date.now;
  const random = config.random ?? Math.random;
  const retryDelays = config.retryDelaysMs ?? RETRY_DELAYS_MS;
  const skips = config.retrySkips ?? retriesSkippedUntil;
  const preHeaderRetried = config.preHeaderRetried ?? preHeaderFailuresRetriedBelow(config.primary.id);
  const holdMs = config.holdMs ?? HOLD_MAX_MS;
  const primary: Rung = { id: config.primary.id, model: config.primary.model as unknown as AnyModel };
  const fallbacks: Rung[] = config.fallbacks.map((c) => ({
    id: c.id,
    model: c.model as unknown as AnyModel,
  }));
  const noted: NoticeLedger = new Map();

  function shouldNote(thread: string | undefined): boolean {
    if (!thread) return true;
    const last = noted.get(thread);
    return last === undefined || now() - last >= NOTICE_REPEAT_MS;
  }

  function markNoted(thread: string | undefined): void {
    if (!thread) return;
    if (noted.size >= NOTICE_LEDGER_CAP) noted.clear();
    noted.set(thread, now());
  }

  /** Where a call's sequence stands on the agent's own model: its latest failure, to surface. */
  type PrimaryState = { error: unknown; replay: Replay | null };

  /**
   * The attempts for one call, in order: the primary, its retries while it
   * answers "busy" and the budget lasts, then each fallback with the note.
   * Each attempt is yielded as soon as it is ok, held or unavailable; to go
   * on, the caller sends back the error that made it fail (a held response
   * can fail after it was yielded).
   */
  async function* attempts(
    call: ModelCall,
    options: CallOptions,
    thread: string | undefined,
    noticeFor: () => string | null,
    state: PrimaryState,
  ): AsyncGenerator<Attempt, void, unknown> {
    let error: unknown = yield {
      opened: await attempt(primary.model, call, options, null, holdMs),
      primary: true,
      served: () => skips.delete(primary.id),
    };
    if (now() >= (skips.get(primary.id) ?? 0)) {
      for (let retry = 0; ; retry += 1) {
        const wait = retriedBelow(error, call, preHeaderRetried)
          ? null
          : retryWait(error, retry, retryDelays, now(), random());
        if (wait === null) {
          if (retry > 0) skips.set(primary.id, now() + RETRY_SKIP_MS);
          break;
        }
        console.warn(
          `${tag} ${primary.id} unavailable (${describeModelError(error)}); retry ${retry + 1}/${retryDelays.length} in ${wait}ms`,
        );
        await pause(wait, options.abortSignal);
        if (options.abortSignal?.aborted) return;
        error = yield {
          opened: await attempt(primary.model, call, options, null, holdMs),
          primary: true,
          served: () => {
            skips.delete(primary.id);
            console.log(`${tag} ${primary.id} recovered on retry ${retry + 1}`);
          },
        };
      }
    }
    const notice = noticeFor();
    for (const rung of fallbacks) {
      if (options.abortSignal?.aborted) return;
      console.warn(`${tag} ${primary.id} unavailable (${describeModelError(state.error)}); trying ${rung.id}`);
      let opened: Opened;
      try {
        opened = await attempt(rung.model, call, options, notice, holdMs);
      } catch (failure) {
        console.warn(`${tag} ${rung.id} failed too (${describeModelError(failure)})`);
        continue;
      }
      const failed = yield {
        opened,
        primary: false,
        served: () => {
          if (notice) markNoted(thread);
          console.log(`${tag} served by ${rung.id} while ${primary.id} is unavailable`);
        },
      };
      console.warn(`${tag} ${rung.id} unavailable too (${describeModelError(failed)})`);
    }
  }

  /**
   * The stream Mastra gets for a response that started thinking: its prelude,
   * then a placeholder thinking block, so the web chat shows "Thinking…" (and
   * times it) at once while the real parts stay held. When the response
   * commits, the placeholder closes and the held parts follow. When it fails
   * with an availability error instead, the call's next attempts (a retry,
   * then the ladder) run under the same placeholder, their own prelude
   * dropped since the reader has one; with none left, the stream ends with
   * the primary's error. The placeholder carries no text and no provider
   * metadata, so every provider's converter skips it when the saved step is
   * sent back (OpenAI and Anthropic warn and skip, Gemini drops empty text).
   */
  function heldStream(
    first: Attempt & { opened: { kind: "held" } },
    walk: AsyncGenerator<Attempt, void, unknown>,
    state: PrimaryState,
  ): ReadableStream<StreamPart> {
    const id = `${THINKING_PART_ID}-${(thinkingSerial += 1)}`;
    let active: ReadableStreamDefaultReader<StreamPart> = first.opened.hold.reader;

    async function* parts(): AsyncGenerator<StreamPart> {
      let current: Attempt & { opened: { kind: "held" } } = first;
      yield* splitPrelude(current.opened.hold.parts).prelude;
      yield { type: "reasoning-start", id };
      for (;;) {
        const hold = current.opened.hold;
        active = hold.reader;
        let read: Awaited<ReturnType<typeof readHold>>;
        try {
          read = await readHold(hold, holdMs, false);
        } catch (error) {
          yield { type: "reasoning-end", id };
          yield { type: "error", error };
          return;
        }
        if (read.kind !== "unavailable") {
          current.served();
          yield { type: "reasoning-end", id };
          yield* withNotice(splitPrelude(hold.parts).rest, hold.notice);
          if (read.kind === "committed" && !read.exhausted) yield* remaining(hold.reader, hold.pending);
          return;
        }
        if (current.primary) Object.assign(state, { error: read.error, replay: null });
        let error = read.error;
        for (;;) {
          let step: IteratorResult<Attempt, void>;
          try {
            step = await walk.next(error);
          } catch (failure) {
            yield { type: "reasoning-end", id };
            yield { type: "error", error: failure };
            return;
          }
          if (step.done) {
            console.warn(`${tag} every model on the lane failed; surfacing ${primary.id}'s error`);
            yield { type: "reasoning-end", id };
            yield { type: "error", error: state.error };
            return;
          }
          const next = step.value;
          if (next.opened.kind === "unavailable") {
            if (next.primary) Object.assign(state, { error: next.opened.error, replay: next.opened.replay });
            error = next.opened.error;
            continue;
          }
          if (next.opened.kind === "ok") {
            next.served();
            yield { type: "reasoning-end", id };
            const served = (next.opened.result as StreamResult).stream.getReader();
            active = served;
            let leading = true;
            for (let part = await served.read(); !part.done; part = await served.read()) {
              if (leading && PRELUDE_PARTS.has(part.value.type)) continue;
              leading = false;
              yield part.value;
            }
            return;
          }
          current = next as Attempt & { opened: { kind: "held" } };
          break;
        }
      }
    }

    const iterator = parts();
    return new ReadableStream<StreamPart>({
      async pull(controller) {
        const next = await iterator.next();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      },
      async cancel(reason) {
        await active.cancel(reason).catch(() => undefined);
        await iterator.return(undefined);
      },
    });
  }

  async function withFallback(call: ModelCall, received: CallOptions): Promise<unknown> {
    const { options, locale, quiet } = takeOwnHeaders(received);
    const thread = options.headers?.[THREAD_HEADER] || undefined;
    let notice: string | null | undefined;
    const noticeFor = () => {
      notice ??= !quiet && shouldNote(thread) ? laneFallbackNotice(options.prompt, locale) : null;
      return notice;
    };
    const state: PrimaryState = { error: undefined, replay: null };
    const walk = attempts(call, options, thread, noticeFor, state);
    for (let step = await walk.next(); !step.done; ) {
      const current = step.value;
      if (current.opened.kind === "ok") {
        current.served();
        return current.opened.result;
      }
      if (current.opened.kind === "held") {
        const held = current as Attempt & { opened: { kind: "held" } };
        return { ...current.opened.result, stream: heldStream(held, walk, state) };
      }
      if (current.primary) Object.assign(state, { error: current.opened.error, replay: current.opened.replay });
      step = await walk.next(current.opened.error);
    }
    console.warn(`${tag} every model on the lane failed; surfacing ${primary.id}'s error`);
    if (state.replay) {
      return { ...state.replay.result, stream: fromParts(state.replay.parts) };
    }
    throw state.error;
  }

  const wrapper: AnyModel = {
    specificationVersion: primary.model.specificationVersion,
    provider: primary.model.provider,
    modelId: primary.model.modelId,
    get supportedUrls() {
      return primary.model.supportedUrls;
    },
    doGenerate: (options) => withFallback("doGenerate", options),
    doStream: (options) => withFallback("doStream", options),
  };
  return wrapper as unknown as LaneLanguageModel;
}
