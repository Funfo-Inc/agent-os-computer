import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import {
  LANE_FALLBACK_NOTICE,
  LOCALE_HEADER,
  NOTICE_HEADER,
  type LaneLanguageModel,
  NOTICE_REPEAT_MS,
  RETRY_SKIP_MS,
  laneFallbackNotice,
  preHeaderFailuresRetriedBelow,
  withLaneFallback,
} from "./lane-fallback-model.js";

type Part = { type: string; [key: string]: unknown };

/** How a fake model answers `doStream`. */
type StreamBehavior =
  /** The call itself rejects (an HTTP status before the stream opens). */
  | { reject: unknown }
  /** The stream emits these parts and closes. */
  | { parts: Part[] }
  /** The stream emits these parts and then fails (socket dropped). */
  | { parts: Part[]; thenFail: unknown };

type Fake = {
  model: LaneLanguageModel;
  calls: { stream: number; generate: number };
};

/** What the wrapper looks like to a test: the two calls, loosely typed. */
type Loose = {
  specificationVersion: string;
  provider: string;
  modelId: string;
  supportedUrls: unknown;
  doStream(options: object): Promise<{ stream: ReadableStream<Part>; request?: unknown }>;
  doGenerate(options: object): Promise<unknown>;
};

function fake(
  id: string,
  stream: StreamBehavior,
  generate: { reject: unknown } | { value: unknown } = { value: { content: [], id } },
): Fake {
  const calls = { stream: 0, generate: 0 };
  const model = {
    specificationVersion: "v2",
    provider: id.split("/")[0],
    modelId: id.split("/")[1],
    supportedUrls: { [`x-${id}`]: [] },
    async doStream() {
      calls.stream += 1;
      if ("reject" in stream) throw stream.reject;
      const parts = stream.parts;
      const failure = "thenFail" in stream ? stream.thenFail : undefined;
      return {
        request: { body: `request-by-${id}` },
        stream: new ReadableStream<Part>({
          start(controller) {
            for (const part of parts) controller.enqueue(part);
            if (failure !== undefined) controller.error(failure);
            else controller.close();
          },
        }),
      };
    },
    async doGenerate() {
      calls.generate += 1;
      if ("reject" in generate) throw generate.reject;
      return generate.value;
    },
  };
  return { model: model as unknown as LaneLanguageModel, calls };
}

const IDS = ["openai/gpt-5.6-terra", "openai/gpt-6-astra", "openai/gpt-5.6-sol", "openai/gpt-5.6-luna"];

type WrapOptions = {
  now?: () => number;
  random?: () => number;
  retryDelaysMs?: readonly number[];
  retrySkips?: Map<string, number>;
  preHeaderRetried?: boolean;
  holdMs?: number;
  primaryId?: string;
  agentSlug?: string;
};

/**
 * Wrapped with no retries unless a test asks for them, so the ladder tests
 * stay about the ladder, and with skip windows of its own, so one test's
 * outage doesn't leak into the next.
 */
function wrap(primary: Fake, fallbacks: Fake[], opts: WrapOptions = {}): Loose {
  const { primaryId = IDS[0]!, agentSlug = "leader", ...rest } = opts;
  return withLaneFallback({
    agentSlug,
    primary: { id: primaryId, model: primary.model },
    fallbacks: fallbacks.map((f, i) => ({ id: IDS[i + 1]!, model: f.model })),
    retryDelaysMs: [],
    retrySkips: new Map(),
    ...rest,
  }) as unknown as Loose;
}

/**
 * A model whose stream calls answer from `behaviors` in turn, the last one
 * repeating — "busy, then fine" and the like.
 */
function sequence(id: string, behaviors: StreamBehavior[]): Fake {
  const calls = { stream: 0, generate: 0 };
  const model = {
    ...(fake(id, { parts: [] }).model as unknown as Record<string, unknown>),
    async doStream() {
      const behavior = behaviors[Math.min(calls.stream, behaviors.length - 1)]!;
      calls.stream += 1;
      return (fake(id, behavior).model as unknown as Loose).doStream({});
    },
  };
  return { model: model as unknown as LaneLanguageModel, calls };
}

async function drain(stream: ReadableStream<Part>): Promise<Part[]> {
  const out: Part[] = [];
  const reader = stream.getReader();
  for (;;) {
    const next = await reader.read();
    if (next.done) return out;
    out.push(next.value);
  }
}

function apiError(message: string, statusCode: number): Error {
  const err = new Error(message);
  err.name = "AI_APICallError";
  return Object.assign(err, { statusCode, isRetryable: statusCode === 429 || statusCode >= 500 });
}

/** A connection that dropped, as the AI SDK reports it: retryable, no status, undici's socket error as the cause. */
function dropped(message = "other side closed"): Error {
  const cause = Object.assign(new Error(message), { code: "UND_ERR_SOCKET" });
  const err = new Error(`Cannot connect to API: ${message}`, { cause });
  err.name = "AI_APICallError";
  return Object.assign(err, { isRetryable: true });
}

const OVERLOADED_PART: Part = {
  type: "error",
  error: {
    type: "error",
    error: { type: "service_unavailable_error", code: "server_is_overloaded", message: "Our servers are currently overloaded." },
  },
};
const PRELUDE: Part[] = [{ type: "stream-start", warnings: [] }, { type: "response-metadata", id: "resp_1" }];
const HELLO: Part[] = [
  ...PRELUDE,
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: "hello" },
  { type: "text-end", id: "t" },
  { type: "finish", finishReason: "stop", usage: {} },
];

/** Thinking with no visible text, as the Codex backend streams it. */
const THINKING: Part[] = [
  { type: "reasoning-start", id: "rs_1" },
  { type: "reasoning-end", id: "rs_1" },
];
/** A command's arguments, part-way written. */
const HALF_TOOL_CALL: Part[] = [
  { type: "tool-input-start", id: "call_1", toolName: "execute_command" },
  { type: "tool-input-delta", id: "call_1", delta: '{"command":"mkdir -p users/' },
];

/** The placeholder thinking block a held response shows, with its per-response id normalized. */
const PLACEHOLDER: Part[] = [
  { type: "reasoning-start", id: "placeholder" },
  { type: "reasoning-end", id: "placeholder" },
];
/** `parts` with every placeholder's id normalized to PLACEHOLDER's. */
function placeholders(parts: Part[]): Part[] {
  return parts.map((part) =>
    String(part.id ?? "").startsWith("lane-fallback-thinking-") ? { ...part, id: "placeholder" } : part,
  );
}

/** A model whose stream emits each batch of parts `at` ms after the call, then closes. */
function timed(id: string, batches: Array<{ at: number; parts: Part[] }>): Fake {
  const calls = { stream: 0, generate: 0 };
  const model = {
    ...(fake(id, { parts: [] }).model as unknown as Record<string, unknown>),
    async doStream() {
      calls.stream += 1;
      return {
        stream: new ReadableStream<Part>({
          start(controller) {
            for (const batch of batches) {
              setTimeout(() => {
                for (const part of batch.parts) controller.enqueue(part);
                if (batch === batches[batches.length - 1]) controller.close();
              }, batch.at);
            }
          },
        }),
      };
    },
  };
  return { model: model as unknown as LaneLanguageModel, calls };
}

/** The note a call with no prompt gets: English, naming no model. */
const NOTE = LANE_FALLBACK_NOTICE.en;

/** The note as the wrapper splices it: its own text block, after the prelude. */
function noteParts(text: string): Part[] {
  return [
    { type: "text-start", id: "lane-fallback-notice" },
    { type: "text-delta", id: "lane-fallback-notice", delta: `${text}\n\n` },
    { type: "text-end", id: "lane-fallback-notice" },
  ];
}
function withNote(parts: Part[], text: string): Part[] {
  const at = parts.findIndex((p) => p.type !== "stream-start" && p.type !== "response-metadata");
  const prelude = at === -1 ? parts : parts.slice(0, at);
  const rest = at === -1 ? [] : parts.slice(at);
  return [...prelude, ...noteParts(text), ...rest];
}

let warnings: string[] = [];
let logs: string[] = [];

beforeEach(() => {
  warnings = [];
  logs = [];
  mock.method(console, "warn", (...args: unknown[]) => {
    warnings.push(args.map(String).join(" "));
  });
  mock.method(console, "log", (...args: unknown[]) => {
    logs.push(args.map(String).join(" "));
  });
});
afterEach(() => mock.restoreAll());

describe("withLaneFallback: doStream", () => {
  it("passes a healthy primary through untouched, parts and result fields alike", async () => {
    const primary = fake("openai/gpt-5.6-terra", { parts: HELLO });
    const astra = fake("openai/gpt-6-astra", { parts: [] });
    const result = await wrap(primary, [astra]).doStream({});
    assert.deepEqual(await drain(result.stream), HELLO);
    assert.deepEqual(result.request, { body: "request-by-openai/gpt-5.6-terra" });
    assert.equal(astra.calls.stream, 0);
    assert.deepEqual(warnings, []);
  });

  it("re-issues the request to the strongest fallback when the primary is rejected, and says so", async () => {
    const primary = fake("openai/gpt-5.6-terra", { reject: apiError("Overloaded", 529) });
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const sol = fake("openai/gpt-5.6-sol", { parts: HELLO });
    const result = await wrap(primary, [astra, sol]).doStream({});
    assert.deepEqual(await drain(result.stream), withNote(HELLO, NOTE));
    assert.deepEqual(result.request, { body: "request-by-openai/gpt-6-astra" });
    assert.equal(astra.calls.stream, 1);
    assert.equal(sol.calls.stream, 0);
    assert.match(warnings[0] ?? "", /agent=leader openai\/gpt-5\.6-terra unavailable \(HTTP 529: Overloaded\); trying openai\/gpt-6-astra/);
    assert.match(logs[0] ?? "", /served by openai\/gpt-6-astra while openai\/gpt-5\.6-terra is unavailable/);
  });

  it("swaps invisibly when the overload arrives as a stream part before any content", async () => {
    const primary = fake("openai/gpt-5.6-terra", { parts: [...PRELUDE, OVERLOADED_PART] });
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const result = await wrap(primary, [astra]).doStream({});
    assert.deepEqual(await drain(result.stream), withNote(HELLO, NOTE));
    assert.equal(astra.calls.stream, 1);
    assert.match(warnings[0] ?? "", /unavailable \(server_is_overloaded\)/);
  });

  it("swaps when the primary's stream drops before any content", async () => {
    const primary = fake("openai/gpt-5.6-terra", { parts: PRELUDE, thenFail: new Error("read ECONNRESET") });
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const result = await wrap(primary, [astra]).doStream({});
    assert.deepEqual(await drain(result.stream), withNote(HELLO, NOTE));
  });

  it("swaps invisibly when the overload arrives after only thinking and a half-written tool call", async () => {
    // 2026-10-30: gpt-6.1-sol had thought and was writing a command's
    // arguments when OpenAI sent server_is_overloaded, 3.8 s into the step.
    const parts = [...PRELUDE, ...THINKING, ...HALF_TOOL_CALL, OVERLOADED_PART];
    const primary = fake("openai/gpt-5.6-terra", { parts });
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const result = await wrap(primary, [astra]).doStream({});
    // "Thinking…" shows at once and stays up across the switch; none of the
    // failed attempt's parts reach the reader.
    assert.deepEqual(placeholders(await drain(result.stream)), [
      ...PRELUDE,
      ...PLACEHOLDER,
      ...noteParts(NOTE),
      ...HELLO.slice(2),
    ]);
    assert.equal(astra.calls.stream, 1);
    assert.match(warnings[0] ?? "", /unavailable \(server_is_overloaded\); trying openai\/gpt-6-astra/);
    assert.match(logs[0] ?? "", /served by openai\/gpt-6-astra/);
  });

  it("shows the placeholder at once and the held parts once the response commits, in order", async () => {
    const parts = [
      ...PRELUDE,
      ...THINKING,
      ...HALF_TOOL_CALL,
      { type: "tool-input-end", id: "call_1" },
      { type: "tool-call", toolCallId: "call_1", toolName: "execute_command", input: '{"command":"ls"}' },
      { type: "finish", finishReason: "tool-calls", usage: {} },
    ];
    const primary = fake("openai/gpt-5.6-terra", { parts });
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const served = await drain((await wrap(primary, [astra]).doStream({})).stream);
    assert.deepEqual(placeholders(served), [...PRELUDE, ...PLACEHOLDER, ...parts.slice(2)]);
    assert.equal(astra.calls.stream, 0);
  });

  it("answers the call as soon as the model starts thinking, before the response commits", async () => {
    const primary = timed("openai/gpt-5.6-terra", [
      { at: 0, parts: [...PRELUDE, { type: "reasoning-start", id: "r" }] },
      { at: 80, parts: [{ type: "reasoning-end", id: "r" }, ...HELLO.slice(2)] },
    ]);
    const started = Date.now();
    const result = await wrap(primary, [fake("openai/gpt-6-astra", { parts: HELLO })]).doStream({});
    const reader = result.stream.getReader();
    const early: Part[] = [];
    for (let i = 0; i < 3; i += 1) early.push((await reader.read()).value as Part);
    assert.ok(Date.now() - started < 60, `placeholder after ${Date.now() - started}ms`);
    assert.deepEqual(placeholders(early), [...PRELUDE, PLACEHOLDER[0]]);
    const rest: Part[] = [];
    for (let next = await reader.read(); !next.done; next = await reader.read()) rest.push(next.value);
    assert.deepEqual(placeholders(rest), [PLACEHOLDER[1], { type: "reasoning-start", id: "r" }, { type: "reasoning-end", id: "r" }, ...HELLO.slice(2)]);
  });

  it("does not swap after a finished tool call", async () => {
    const parts = [
      ...PRELUDE,
      ...THINKING,
      { type: "tool-call", toolCallId: "call_1", toolName: "execute_command", input: '{"command":"ls"}' },
      OVERLOADED_PART,
    ];
    const primary = fake("openai/gpt-5.6-terra", { parts });
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const served = await drain((await wrap(primary, [astra]).doStream({})).stream);
    assert.deepEqual(placeholders(served), [...PRELUDE, ...PLACEHOLDER, ...parts.slice(2)]);
    assert.equal(astra.calls.stream, 0);
  });

  it("releases the held parts once the hold runs out, and lets a later overload through", async () => {
    const primary = timed("openai/gpt-5.6-terra", [
      { at: 0, parts: [...PRELUDE, { type: "reasoning-start", id: "r" }] },
      { at: 120, parts: [{ type: "reasoning-delta", id: "r", delta: "still thinking" }, OVERLOADED_PART] },
    ]);
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const result = await wrap(primary, [astra], { holdMs: 20 }).doStream({});
    const reader = result.stream.getReader();
    const types: string[] = [];
    let releasedAt = 0;
    const started = Date.now();
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      types.push(String(next.value.type));
      if (next.value.type === "reasoning-start" && next.value.id === "r") releasedAt = Date.now() - started;
    }
    assert.deepEqual(types, [
      "stream-start",
      "response-metadata",
      "reasoning-start",
      "reasoning-end",
      "reasoning-start",
      "reasoning-delta",
      "error",
    ]);
    // Released when the hold ran out, not when the next part arrived.
    assert.ok(releasedAt < 100, `released after ${releasedAt}ms`);
    assert.equal(astra.calls.stream, 0);
  });

  it("ends with the primary's error when the whole ladder fails during the hold", async () => {
    const primary = fake("openai/gpt-5.6-terra", { parts: [...PRELUDE, ...THINKING, OVERLOADED_PART] });
    const astra = fake("openai/gpt-6-astra", { reject: apiError("Overloaded", 529) });
    const served = placeholders(await drain((await wrap(primary, [astra]).doStream({})).stream));
    assert.deepEqual(served, [...PRELUDE, ...PLACEHOLDER, OVERLOADED_PART]);
    assert.match(warnings.join("\n"), /every model on the lane failed; surfacing openai\/gpt-5\.6-terra's error/);
  });

  it("does not swap once content has started streaming", async () => {
    const parts = [...PRELUDE, { type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "par" }, OVERLOADED_PART];
    const primary = fake("openai/gpt-5.6-terra", { parts });
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const result = await wrap(primary, [astra]).doStream({});
    assert.deepEqual(await drain(result.stream), parts);
    assert.equal(astra.calls.stream, 0);
    assert.deepEqual(warnings, []);
  });

  it("walks the ladder in order, skipping a rung that fails for any reason", async () => {
    const primary = fake("openai/gpt-5.6-terra", { reject: apiError("Service Unavailable", 503) });
    const astra = fake("openai/gpt-6-astra", { reject: apiError("Overloaded", 529) });
    const sol = fake("openai/gpt-5.6-sol", { reject: apiError("Unsupported parameter", 400) });
    const luna = fake("openai/gpt-5.6-luna", { parts: HELLO });
    const result = await wrap(primary, [astra, sol, luna]).doStream({});
    assert.deepEqual(await drain(result.stream), withNote(HELLO, NOTE));
    assert.equal(astra.calls.stream, 1);
    assert.equal(sol.calls.stream, 1);
    assert.equal(luna.calls.stream, 1);
    assert.match(warnings.join("\n"), /openai\/gpt-6-astra unavailable too/);
    assert.match(warnings.join("\n"), /openai\/gpt-5\.6-sol failed too \(HTTP 400: Unsupported parameter\)/);
  });

  it("surfaces the primary's own error when the whole ladder is rejected", async () => {
    const primaryError = apiError("Overloaded", 529);
    const primary = fake("openai/gpt-5.6-terra", { reject: primaryError });
    const astra = fake("openai/gpt-6-astra", { reject: apiError("Service Unavailable", 503) });
    const sol = fake("openai/gpt-5.6-sol", { reject: apiError("Bad Gateway", 502) });
    await assert.rejects(wrap(primary, [astra, sol]).doStream({}), (err) => err === primaryError);
    assert.match(warnings.at(-1) ?? "", /every model on the lane failed; surfacing openai\/gpt-5\.6-terra's error/);
  });

  it("re-emits the primary's stream verbatim when the ladder fails and its error was a part", async () => {
    const parts = [...PRELUDE, OVERLOADED_PART];
    const primary = fake("openai/gpt-5.6-terra", { parts });
    const astra = fake("openai/gpt-6-astra", { reject: apiError("Overloaded", 529) });
    const result = await wrap(primary, [astra]).doStream({});
    assert.deepEqual(await drain(result.stream), parts);
    assert.deepEqual(result.request, { body: "request-by-openai/gpt-5.6-terra" });
  });

  it("leaves non-capacity failures of the primary alone", async () => {
    const auth = apiError("Incorrect API key provided", 401);
    const primary = fake("openai/gpt-5.6-terra", { reject: auth });
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    await assert.rejects(wrap(primary, [astra]).doStream({}), (err) => err === auth);
    assert.equal(astra.calls.stream, 0);
    assert.deepEqual(warnings, []);
  });

  it("does not walk the lane for an account-level limit (that is the cross-lane fallback's job)", async () => {
    const quota = apiError("You have hit your usage limit.", 429);
    const primary = fake("codex/gpt-5.6-sol", { reject: quota });
    const astra = fake("codex/gpt-6-astra", { parts: HELLO });
    await assert.rejects(wrap(primary, [astra]).doStream({}), (err) => err === quota);
    assert.equal(astra.calls.stream, 0);
  });

  it("passes a non-capacity error part through as-is", async () => {
    const parts = [...PRELUDE, { type: "error", error: { error: { code: "invalid_request", message: "bad image" } } }];
    const primary = fake("openai/gpt-5.6-terra", { parts });
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const result = await wrap(primary, [astra]).doStream({});
    assert.deepEqual(await drain(result.stream), parts);
    assert.equal(astra.calls.stream, 0);
  });

  it("stops walking once the run is aborted", async () => {
    const primaryError = apiError("Overloaded", 529);
    const primary = fake("openai/gpt-5.6-terra", { reject: primaryError });
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      wrap(primary, [astra]).doStream({ abortSignal: controller.signal }),
      (err) => err === primaryError,
    );
    assert.equal(astra.calls.stream, 0);
  });
});

describe("withLaneFallback: retrying the agent's own model first", () => {
  const BUSY: StreamBehavior = { reject: apiError("Overloaded", 529) };
  const withHeaders = (headers: Record<string, string>) =>
    Object.assign(apiError("Rate limit reached", 429), { responseHeaders: headers });

  it("retries a busy primary and, once it answers, leaves no trace in the reply", async () => {
    const primary = sequence("openai/gpt-5.6-terra", [BUSY, { parts: HELLO }]);
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const result = await wrap(primary, [astra], { retryDelaysMs: [0, 0] }).doStream({});
    assert.deepEqual(await drain(result.stream), HELLO);
    assert.equal(primary.calls.stream, 2);
    assert.equal(astra.calls.stream, 0);
    assert.match(warnings[0] ?? "", /openai\/gpt-5\.6-terra unavailable \(HTTP 529: Overloaded\); retry 1\/2 in 0ms/);
    assert.match(logs[0] ?? "", /openai\/gpt-5\.6-terra recovered on retry 1/);
  });

  it("retries an overload that arrived mid tool-call arguments, and the reply shows only the retry", async () => {
    const primary = sequence("openai/gpt-5.6-terra", [
      { parts: [...PRELUDE, ...THINKING, ...HALF_TOOL_CALL, OVERLOADED_PART] },
      { parts: HELLO },
    ]);
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const result = await wrap(primary, [astra], { retryDelaysMs: [0, 0] }).doStream({});
    assert.deepEqual(placeholders(await drain(result.stream)), [...PRELUDE, ...PLACEHOLDER, ...HELLO.slice(2)]);
    assert.equal(primary.calls.stream, 2);
    assert.equal(astra.calls.stream, 0);
    assert.match(logs[0] ?? "", /openai\/gpt-5\.6-terra recovered on retry 1/);
  });

  it("retries an overload that arrived as a stream part", async () => {
    const primary = sequence("openai/gpt-5.6-terra", [{ parts: [...PRELUDE, OVERLOADED_PART] }, { parts: HELLO }]);
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const result = await wrap(primary, [astra], { retryDelaysMs: [0, 0] }).doStream({});
    assert.deepEqual(await drain(result.stream), HELLO);
    assert.equal(primary.calls.stream, 2);
    assert.equal(astra.calls.stream, 0);
  });

  it("switches models, with the note, once the retries run out", async () => {
    const primary = fake("openai/gpt-5.6-terra", { reject: apiError("Service Unavailable", 503) });
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const result = await wrap(primary, [astra], { retryDelaysMs: [0, 0] }).doStream({});
    assert.deepEqual(await drain(result.stream), withNote(HELLO, NOTE));
    assert.equal(primary.calls.stream, 3);
    assert.equal(astra.calls.stream, 1);
  });

  it("skips the retries for a while after they ran out", async () => {
    let clock = 1_000;
    const primary = fake("openai/gpt-5.6-terra", BUSY);
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const wrapped = wrap(primary, [astra], { retryDelaysMs: [0, 0], now: () => clock });
    await drain((await wrapped.doStream({})).stream);
    assert.equal(primary.calls.stream, 3);
    await drain((await wrapped.doStream({})).stream);
    assert.equal(primary.calls.stream, 4, "inside the window: one try, then the ladder");
    clock += RETRY_SKIP_MS;
    await drain((await wrapped.doStream({})).stream);
    assert.equal(primary.calls.stream, 7, "after the window: retried again");
    assert.equal(astra.calls.stream, 3);
  });

  it("retries again as soon as the primary has answered once", async () => {
    const primary = sequence("openai/gpt-5.6-terra", [BUSY, BUSY, BUSY, { parts: HELLO }, BUSY, { parts: HELLO }]);
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const wrapped = wrap(primary, [astra], { retryDelaysMs: [0, 0] });
    assert.deepEqual(await drain((await wrapped.doStream({})).stream), withNote(HELLO, NOTE));
    assert.deepEqual(await drain((await wrapped.doStream({})).stream), HELLO);
    assert.deepEqual(await drain((await wrapped.doStream({})).stream), HELLO);
    assert.equal(primary.calls.stream, 6);
    assert.equal(astra.calls.stream, 1);
  });

  it("does not retry a request that never got an answer on a host the fetch layer already retries", async () => {
    const primary = fake("openai/gpt-5.6-terra", { reject: new Error("read ETIMEDOUT") });
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const result = await wrap(primary, [astra], { retryDelaysMs: [0, 0] }).doStream({});
    assert.deepEqual(await drain(result.stream), withNote(HELLO, NOTE));
    assert.equal(primary.calls.stream, 1);
  });

  it("retries a request that never got an answer where nothing below does (the Codex backend)", async () => {
    const primary = sequence("codex/gpt-6.1-sol", [{ reject: new Error("connect ETIMEDOUT 104.18.32.47:443") }, { parts: HELLO }]);
    const astra = fake("codex/gpt-6-astra", { parts: HELLO });
    const result = await wrap(primary, [astra], { retryDelaysMs: [0, 0], primaryId: "codex/gpt-6.1-sol" }).doStream({});
    assert.deepEqual(await drain(result.stream), HELLO);
    assert.equal(primary.calls.stream, 2);
  });

  it("never retries a dropped connection on a stream, which stream-reconnect already retried", async () => {
    for (const primaryId of ["openai/gpt-5.6-terra", "codex/gpt-6.1-sol"]) {
      const primary = fake(primaryId, { reject: dropped() });
      const astra = fake("openai/gpt-6-astra", { parts: HELLO });
      await drain((await wrap(primary, [astra], { retryDelaysMs: [0, 0], primaryId }).doStream({})).stream);
      assert.equal(primary.calls.stream, 1, primaryId);
    }
  });

  it("retries an HTTP answer that reads like a timeout: the provider's gateway did answer", async () => {
    const gateway = apiError("upstream connect error or disconnect/reset before headers. reset reason: connection timeout", 503);
    for (const error of [apiError("Gateway Timeout", 504), gateway]) {
      const primary = sequence("openai/gpt-5.6-terra", [{ reject: error }, { parts: HELLO }]);
      const astra = fake("openai/gpt-6-astra", { parts: HELLO });
      const result = await wrap(primary, [astra], { retryDelaysMs: [0, 0] }).doStream({});
      assert.deepEqual(await drain(result.stream), HELLO);
      assert.equal(primary.calls.stream, 2);
    }
  });

  it("stops retrying when a retry fails with a dropped connection", async () => {
    const primary = sequence("openai/gpt-5.6-terra", [
      { reject: apiError("Overloaded", 529) },
      { reject: dropped("socket hang up") },
      { parts: HELLO },
    ]);
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    await drain((await wrap(primary, [astra], { retryDelaysMs: [0, 0] }).doStream({})).stream);
    assert.equal(primary.calls.stream, 2);
    assert.equal(astra.calls.stream, 1);
  });

  it("retries any failure of a non-streaming call, which nothing below retries", async () => {
    const calls = { generate: 0 };
    const primaryModel = {
      ...(fake("openai/gpt-5.6-terra", { parts: [] }).model as unknown as Record<string, unknown>),
      async doGenerate() {
        calls.generate += 1;
        if (calls.generate === 1) throw new Error("read ETIMEDOUT");
        return { content: [{ type: "text", text: "hi" }] };
      },
    } as unknown as LaneLanguageModel;
    const astra = fake("openai/gpt-6-astra", { parts: [] });
    const wrapped = wrap({ model: primaryModel, calls: { stream: 0, generate: 0 } }, [astra], { retryDelaysMs: [0, 0] });
    assert.deepEqual(await wrapped.doGenerate({}), { content: [{ type: "text", text: "hi" }] });
    assert.equal(calls.generate, 2);
  });

  it("jitters each wait by up to a quarter either way", async () => {
    for (const [random, waited] of [[0, 30], [0.5, 40], [1, 50]] as const) {
      warnings = [];
      const primary = sequence("openai/gpt-5.6-terra", [{ reject: apiError("Overloaded", 529) }, { parts: HELLO }]);
      const astra = fake("openai/gpt-6-astra", { parts: HELLO });
      await drain((await wrap(primary, [astra], { retryDelaysMs: [40], random: () => random }).doStream({})).stream);
      assert.match(warnings[0] ?? "", new RegExp(`retry 1/1 in ${waited}ms`));
    }
  });

  it("shares the skip window between every agent on the same model", async () => {
    const skips = new Map<string, number>();
    const leaderPrimary = fake("openai/gpt-5.6-terra", { reject: apiError("Overloaded", 529) });
    const workerPrimary = fake("openai/gpt-5.6-terra", { reject: apiError("Overloaded", 529) });
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const leader = wrap(leaderPrimary, [astra], { retryDelaysMs: [0, 0], retrySkips: skips });
    const worker = wrap(workerPrimary, [astra], { retryDelaysMs: [0, 0], retrySkips: skips, agentSlug: "worker" });
    await drain((await leader.doStream({})).stream);
    assert.equal(leaderPrimary.calls.stream, 3);
    await drain((await worker.doStream({})).stream);
    assert.equal(workerPrimary.calls.stream, 1, "the leader's outage already spent the retries");
  });

  it("waits as long as the provider asks, within the cap", async () => {
    const primary = sequence("openai/gpt-5.6-terra", [{ reject: withHeaders({ "retry-after-ms": "25" }) }, { parts: HELLO }]);
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const result = await wrap(primary, [astra], { retryDelaysMs: [0, 0] }).doStream({});
    assert.deepEqual(await drain(result.stream), HELLO);
    assert.match(warnings[0] ?? "", /retry 1\/2 in 25ms/);
  });

  it("switches at once when the provider asks for a longer wait than is worth it", async () => {
    const primary = fake("openai/gpt-5.6-terra", { reject: withHeaders({ "retry-after": "30" }) });
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const result = await wrap(primary, [astra], { retryDelaysMs: [0, 0] }).doStream({});
    assert.deepEqual(await drain(result.stream), withNote(HELLO, NOTE));
    assert.equal(primary.calls.stream, 1);
  });

  it("stops waiting, and does not switch, once the run is aborted mid-wait", async () => {
    const primaryError = apiError("Overloaded", 529);
    const primary = fake("openai/gpt-5.6-terra", { reject: primaryError });
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const controller = new AbortController();
    const pending = wrap(primary, [astra], { retryDelaysMs: [60_000] }).doStream({ abortSignal: controller.signal });
    setTimeout(() => controller.abort(), 5);
    await assert.rejects(pending, (err) => err === primaryError);
    assert.equal(primary.calls.stream, 1);
    assert.equal(astra.calls.stream, 0);
  });
});

describe("withLaneFallback: the note in the reply", () => {
  const thread = (id: string) => ({ headers: { "x-thread-id": id } });

  it("tells a thread once, then stays quiet while the same rung keeps answering", async () => {
    const primary = fake("openai/gpt-5.6-terra", { reject: apiError("Overloaded", 529) });
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const wrapped = wrap(primary, [astra]);
    assert.deepEqual(await drain((await wrapped.doStream(thread("t1"))).stream), withNote(HELLO, NOTE));
    assert.deepEqual(await drain((await wrapped.doStream(thread("t1"))).stream), HELLO);
    assert.deepEqual(await drain((await wrapped.doStream(thread("t1"))).stream), HELLO);
    // A different thread is a different reader.
    assert.deepEqual(await drain((await wrapped.doStream(thread("t2"))).stream), withNote(HELLO, NOTE));
  });

  it("stays quiet when the run moves on to a different rung (the note names no model)", async () => {
    const primary = fake("openai/gpt-5.6-terra", { reject: apiError("Overloaded", 529) });
    const astra = sequence("openai/gpt-6-astra", [{ parts: HELLO }, { reject: apiError("Overloaded", 529) }]);
    const sol = fake("openai/gpt-5.6-sol", { parts: HELLO });
    const wrapped = wrap(primary, [astra, sol]);
    assert.deepEqual(await drain((await wrapped.doStream(thread("t1"))).stream), withNote(HELLO, NOTE));
    assert.deepEqual(await drain((await wrapped.doStream(thread("t1"))).stream), HELLO);
    assert.equal(sol.calls.stream, 1);
  });

  it("repeats the note once the window has passed", async () => {
    let clock = 1_000;
    const primary = fake("openai/gpt-5.6-terra", { reject: apiError("Overloaded", 529) });
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const wrapped = wrap(primary, [astra], { now: () => clock });
    assert.deepEqual(await drain((await wrapped.doStream(thread("t1"))).stream), withNote(HELLO, NOTE));
    clock += NOTICE_REPEAT_MS - 1;
    assert.deepEqual(await drain((await wrapped.doStream(thread("t1"))).stream), HELLO);
    clock += 1;
    assert.deepEqual(await drain((await wrapped.doStream(thread("t1"))).stream), withNote(HELLO, NOTE));
  });

  it("notes every reply when the call carries no thread", async () => {
    const primary = fake("openai/gpt-5.6-terra", { reject: apiError("Overloaded", 529) });
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const wrapped = wrap(primary, [astra]);
    assert.deepEqual(await drain((await wrapped.doStream({})).stream), withNote(HELLO, NOTE));
    assert.deepEqual(await drain((await wrapped.doStream({})).stream), withNote(HELLO, NOTE));
  });

  it("does not note a reply that never fell over, even after one that did", async () => {
    let down = true;
    const primaryModel = {
      ...(fake("openai/gpt-5.6-terra", { parts: HELLO }).model as unknown as Record<string, unknown>),
      async doStream() {
        if (down) throw apiError("Overloaded", 529);
        return (fake("openai/gpt-5.6-terra", { parts: HELLO }).model as unknown as Loose).doStream({});
      },
    } as unknown as LaneLanguageModel;
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const wrapped = wrap({ model: primaryModel, calls: { stream: 0, generate: 0 } }, [astra]);
    assert.deepEqual(await drain((await wrapped.doStream(thread("t1"))).stream), withNote(HELLO, NOTE));
    down = false;
    assert.deepEqual(await drain((await wrapped.doStream(thread("t1"))).stream), HELLO);
  });

  it("puts the note before the reply's content even when the served stream starts with reasoning", async () => {
    const thinking: Part[] = [...PRELUDE, { type: "reasoning-start", id: "r" }, { type: "reasoning-end", id: "r" }, ...HELLO.slice(2)];
    const primary = fake("openai/gpt-5.6-terra", { reject: apiError("Overloaded", 529) });
    const astra = fake("openai/gpt-6-astra", { parts: thinking });
    const parts = placeholders(await drain((await wrap(primary, [astra]).doStream({})).stream));
    assert.deepEqual(parts.slice(0, 2), PRELUDE);
    // The fallback started thinking, so its placeholder comes first; the note
    // still leads the reply's content.
    assert.deepEqual(parts.slice(2, 4), PLACEHOLDER);
    assert.deepEqual(parts.slice(4, 7), noteParts(NOTE));
    assert.equal(parts[7]?.type, "reasoning-start");
  });

  it("speaks the language of the person's latest message", async () => {
    const primary = fake("codex/gpt-6.1-sol", { reject: apiError("Overloaded", 529) });
    const astra = fake("codex/gpt-6-astra", { parts: HELLO });
    const wrapped = wrap(primary, [astra]);
    const asked = (text: string) => ({ prompt: [{ role: "user", content: [{ type: "text", text }] }] });
    assert.deepEqual(
      await drain((await wrapped.doStream(asked("本日分の営業報告と決済証憑を添付します。内容を確認してください"))).stream),
      withNote(HELLO, "※ AIモデルが混み合っているため、別のモデルに切り替えて処理を続けています。"),
    );
    assert.deepEqual(
      await drain((await wrapped.doStream(asked("请帮我检查今天的营业报告"))).stream),
      withNote(HELLO, "注：AI 模型当前繁忙，已切换到其他模型继续处理。"),
    );
    assert.deepEqual(await drain((await wrapped.doStream(asked("Please check today's report"))).stream), withNote(HELLO, NOTE));
  });
});

describe("withLaneFallback: the reader's language, when the run knows it", () => {
  it("writes the note in the header's language and keeps the header from every model", async () => {
    const seen: (Record<string, string | undefined> | undefined)[] = [];
    const recording = (id: string, behavior: StreamBehavior): Fake => {
      const inner = fake(id, behavior);
      const model = {
        ...(inner.model as unknown as Record<string, unknown>),
        async doStream(options: { headers?: Record<string, string | undefined> }) {
          seen.push(options.headers);
          return (inner.model as unknown as Loose).doStream(options);
        },
      };
      return { model: model as unknown as LaneLanguageModel, calls: inner.calls };
    };
    const primary = recording("openai/gpt-5.6-terra", { reject: apiError("Overloaded", 529) });
    const astra = recording("openai/gpt-6-astra", { parts: HELLO });
    const result = await wrap(primary, [astra]).doStream({
      headers: { [LOCALE_HEADER]: "ja", "x-thread-id": "t1" },
      prompt: [{ role: "user", content: [{ type: "text", text: "Please check the report" }] }],
    });
    assert.deepEqual(await drain(result.stream), withNote(HELLO, LANE_FALLBACK_NOTICE.ja));
    assert.deepEqual(seen, [{ "x-thread-id": "t1" }, { "x-thread-id": "t1" }]);
  });
});

describe("withLaneFallback: a reply for a member of the public", () => {
  it("switches models without a note when the run asks for none, and keeps the header from every model", async () => {
    const seen: (Record<string, string | undefined> | undefined)[] = [];
    const recording = (id: string, behavior: StreamBehavior): Fake => {
      const inner = fake(id, behavior);
      const model = {
        ...(inner.model as unknown as Record<string, unknown>),
        async doStream(options: { headers?: Record<string, string | undefined> }) {
          seen.push(options.headers);
          return (inner.model as unknown as Loose).doStream(options);
        },
      };
      return { model: model as unknown as LaneLanguageModel, calls: inner.calls };
    };
    const primary = recording("openai/gpt-5.6-terra", { reject: apiError("Overloaded", 529) });
    const astra = recording("openai/gpt-6-astra", { parts: HELLO });
    const result = await wrap(primary, [astra]).doStream({
      headers: { [LOCALE_HEADER]: "ja", [NOTICE_HEADER]: "off", "x-thread-id": "t1" },
      prompt: [{ role: "user", content: [{ type: "text", text: "注文が印刷されません" }] }],
    });
    assert.deepEqual(await drain(result.stream), HELLO);
    assert.equal(astra.calls.stream, 1);
    assert.deepEqual(seen, [{ "x-thread-id": "t1" }, { "x-thread-id": "t1" }]);
  });
});

describe("preHeaderFailuresRetriedBelow", () => {
  it("covers the API hosts outbound-retry-fetch retries, not the Codex backend", () => {
    assert.equal(preHeaderFailuresRetriedBelow("openai/gpt-5.6-terra"), true);
    assert.equal(preHeaderFailuresRetriedBelow("anthropic/claude-sonnet-5-5"), true);
    assert.equal(preHeaderFailuresRetriedBelow("google/gemini-3-pro"), true);
    assert.equal(preHeaderFailuresRetriedBelow("codex/gpt-6.1-sol"), false);
  });
});

describe("laneFallbackNotice", () => {
  it("names no model in any language", () => {
    for (const text of Object.values(LANE_FALLBACK_NOTICE)) {
      assert.doesNotMatch(text, /gpt|claude|gemini|codex|openai|anthropic/i);
    }
  });

  it("falls back to English when the prompt has no user text", () => {
    assert.equal(laneFallbackNotice(undefined), LANE_FALLBACK_NOTICE.en);
    assert.equal(laneFallbackNotice([{ role: "system", content: "本日の予定" }]), LANE_FALLBACK_NOTICE.en);
  });

  it("takes a known locale over the prompt, and the prompt over an unknown one", () => {
    const english = [{ role: "user", content: "Please check the report" }];
    assert.equal(laneFallbackNotice(english, "zh-CN"), LANE_FALLBACK_NOTICE["zh-CN"]);
    assert.equal(laneFallbackNotice(english, "fr"), LANE_FALLBACK_NOTICE.en);
  });
});

describe("withLaneFallback: doGenerate", () => {
  it("falls over the same way, with the note as the first content item", async () => {
    const primary = fake("openai/gpt-5.6-terra", { parts: [] }, { reject: apiError("Service Unavailable", 503) });
    const astra = fake("openai/gpt-6-astra", { parts: [] }, { value: { content: [{ type: "text", text: "hi" }], finishReason: "stop" } });
    assert.deepEqual(await wrap(primary, [astra]).doGenerate({}), {
      content: [
        { type: "text", text: `${NOTE}\n\n` },
        { type: "text", text: "hi" },
      ],
      finishReason: "stop",
    });
    assert.equal(primary.calls.generate, 1);
    assert.equal(astra.calls.generate, 1);
  });

  it("rethrows a non-capacity failure without trying the ladder", async () => {
    const bad = apiError("Invalid request", 400);
    const primary = fake("openai/gpt-5.6-terra", { parts: [] }, { reject: bad });
    const astra = fake("openai/gpt-6-astra", { parts: [] });
    await assert.rejects(wrap(primary, [astra]).doGenerate({}), (err) => err === bad);
    assert.equal(astra.calls.generate, 0);
  });

  it("surfaces the primary's error when every rung fails", async () => {
    const primaryError = apiError("Overloaded", 529);
    const primary = fake("openai/gpt-5.6-terra", { parts: [] }, { reject: primaryError });
    const astra = fake("openai/gpt-6-astra", { parts: [] }, { reject: apiError("Bad Gateway", 502) });
    await assert.rejects(wrap(primary, [astra]).doGenerate({}), (err) => err === primaryError);
  });

  it("peeks a stream-shaped generate result the way Mastra's router models answer it", async () => {
    // ModelRouterLanguageModel.doGenerate returns { stream } like doStream does;
    // an overload there is an error part, not a rejection.
    const primary = fake("openai/gpt-5.6-terra", { parts: [...PRELUDE, OVERLOADED_PART] });
    const astra = fake("openai/gpt-6-astra", { parts: HELLO });
    const streamShaped = {
      ...(primary.model as unknown as Record<string, unknown>),
      doGenerate: (primary.model as unknown as { doStream: (o: object) => Promise<unknown> }).doStream,
    } as unknown as LaneLanguageModel;
    const astraShaped = {
      ...(astra.model as unknown as Record<string, unknown>),
      doGenerate: (astra.model as unknown as { doStream: (o: object) => Promise<unknown> }).doStream,
    } as unknown as LaneLanguageModel;
    const wrapped = withLaneFallback({
      agentSlug: "leader",
      primary: { id: "openai/gpt-5.6-terra", model: streamShaped },
      fallbacks: [{ id: "openai/gpt-6-astra", model: astraShaped }],
      retryDelaysMs: [],
    }) as unknown as Loose;
    const result = (await wrapped.doGenerate({})) as { stream: ReadableStream<Part> };
    assert.deepEqual(await drain(result.stream), withNote(HELLO, NOTE));
    assert.equal(astra.calls.stream, 1);
  });
});

describe("withLaneFallback: identity", () => {
  it("mirrors the primary's spec, provider, id and supported URLs", () => {
    const primary = fake("openai/gpt-5.6-terra", { parts: [] });
    const wrapped = wrap(primary, [fake("openai/gpt-6-astra", { parts: [] })]);
    assert.equal(wrapped.specificationVersion, "v2");
    assert.equal(wrapped.provider, "openai");
    assert.equal(wrapped.modelId, "gpt-5.6-terra");
    assert.deepEqual(wrapped.supportedUrls, { "x-openai/gpt-5.6-terra": [] });
  });

  it("hands back the bare primary when there is nothing to fall back to", () => {
    const primary = fake("openai/gpt-4o", { parts: [] });
    const out = withLaneFallback({ agentSlug: "leader", primary: { id: "openai/gpt-4o", model: primary.model }, fallbacks: [] });
    assert.equal(out, primary.model);
  });
});
