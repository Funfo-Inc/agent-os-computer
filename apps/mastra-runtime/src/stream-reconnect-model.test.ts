import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import type { LaneLanguageModel } from "./lane-fallback-model.js";
import { isConnectionDrop } from "./model-availability.js";
import { RECONNECT_DELAYS_MS, withStreamReconnect } from "./stream-reconnect-model.js";

type Part = { type: string; [key: string]: unknown };

/** How one call to the fake answers `doStream`. */
type Attempt =
  /** The call itself rejects. */
  | { reject: unknown }
  /** The stream emits these parts, then closes or fails. */
  | { parts: Part[]; thenFail?: unknown };

type Loose = {
  specificationVersion: string;
  provider: string;
  modelId: string;
  supportedUrls: unknown;
  doStream(options: object): Promise<{ stream: ReadableStream<Part>; request?: unknown }>;
  doGenerate(options: object): Promise<unknown>;
};

/** A model that answers successive `doStream` calls from `attempts`. */
function fake(attempts: Attempt[]) {
  const calls = { stream: 0, generate: 0, cancelled: 0 };
  const model = {
    specificationVersion: "v3",
    provider: "openai.responses",
    modelId: "gpt-6.1-sol",
    supportedUrls: { "image/*": [] },
    async doStream() {
      const attempt = attempts[calls.stream];
      calls.stream += 1;
      if (!attempt) throw new Error("no more attempts scripted");
      if ("reject" in attempt) throw attempt.reject;
      let index = 0;
      return {
        request: { body: `attempt-${calls.stream}` },
        // Pull-based so the parts are delivered before the failure, as a
        // socket cut mid-stream does (erroring in `start` would drop the queue).
        stream: new ReadableStream<Part>({
          pull(controller) {
            const part = attempt.parts[index];
            if (part !== undefined) {
              index += 1;
              controller.enqueue(part);
              return;
            }
            if (attempt.thenFail !== undefined) controller.error(attempt.thenFail);
            else controller.close();
          },
          cancel() {
            calls.cancelled += 1;
          },
        }),
      };
    },
    async doGenerate() {
      calls.generate += 1;
      return { content: [{ type: "text", text: "generated" }] };
    },
  };
  return { model: model as unknown as LaneLanguageModel, calls };
}

function wrap(model: LaneLanguageModel, delays: readonly number[] = [0, 0]): Loose {
  return withStreamReconnect("codex/gpt-6.1-sol", model, delays) as unknown as Loose;
}

/** Everything the stream emits, plus the error it ends with (if any). */
async function drain(stream: ReadableStream<Part>): Promise<{ parts: Part[]; error?: unknown }> {
  const parts: Part[] = [];
  const reader = stream.getReader();
  for (;;) {
    let next: Awaited<ReturnType<typeof reader.read>>;
    try {
      next = await reader.read();
    } catch (error) {
      return { parts, error };
    }
    if (next.done) return { parts };
    parts.push(next.value);
  }
}

/** What undici's fetch throws when the server closes a streaming response early. */
function terminated(): TypeError {
  const socket = Object.assign(new Error("other side closed"), { name: "SocketError", code: "UND_ERR_SOCKET" });
  return new TypeError("terminated", { cause: socket });
}

const PRELUDE: Part[] = [{ type: "stream-start", warnings: [] }, { type: "response-metadata", id: "resp_1" }];
/** A Codex reasoning item: no text, only the encrypted payload on its end part. */
const SILENT_REASONING: Part[] = [
  { type: "reasoning-start", id: "rs_1", providerMetadata: { openai: { itemId: "rs_1" } } },
  { type: "reasoning-end", id: "rs_1", providerMetadata: { openai: { itemId: "rs_1", reasoningEncryptedContent: "gAAA" } } },
];
const ANSWER: Part[] = [
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: "【登録完了】" },
  { type: "text-end", id: "t" },
  { type: "finish", finishReason: "stop", usage: {} },
];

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

afterEach(() => {
  mock.restoreAll();
});

describe("withStreamReconnect", () => {
  it("retries a drop during silent reasoning and serves only the retry's stream", async () => {
    const { model, calls } = fake([
      { parts: [...PRELUDE, ...SILENT_REASONING], thenFail: terminated() },
      { parts: [...PRELUDE, ...SILENT_REASONING, ...ANSWER] },
    ]);
    const result = await wrap(model).doStream({});
    const { parts, error } = await drain(result.stream);
    assert.equal(error, undefined);
    assert.deepEqual(parts, [...PRELUDE, ...SILENT_REASONING, ...ANSWER]);
    assert.equal(calls.stream, 2);
    assert.deepEqual(result.request, { body: "attempt-2" });
    assert.match(warnings[0] ?? "", /\[stream-reconnect\] model=codex\/gpt-6\.1-sol connection dropped before any output \(terminated ← other side closed \(UND_ERR_SOCKET\)\); retry 1\/2/);
    assert.match(logs[0] ?? "", /recovered on retry 1/);
  });

  it("does not retry once visible output has streamed", async () => {
    const failure = terminated();
    const { model, calls } = fake([{ parts: [...PRELUDE, ...ANSWER.slice(0, 2)], thenFail: failure }]);
    const result = await wrap(model).doStream({});
    const { parts, error } = await drain(result.stream);
    assert.deepEqual(parts, [...PRELUDE, ...ANSWER.slice(0, 2)]);
    assert.equal(error, failure);
    assert.equal(calls.stream, 1);
    assert.deepEqual(warnings, []);
  });

  it("treats reasoning with text as visible", async () => {
    const reasoningText: Part[] = [
      { type: "reasoning-start", id: "r" },
      { type: "reasoning-delta", id: "r", delta: "Checking the deposit slip…" },
    ];
    const failure = terminated();
    const { model, calls } = fake([{ parts: [...PRELUDE, ...reasoningText], thenFail: failure }]);
    const { parts, error } = await drain((await wrap(model).doStream({})).stream);
    assert.deepEqual(parts, [...PRELUDE, ...reasoningText]);
    assert.equal(error, failure);
    assert.equal(calls.stream, 1);
  });

  it("retries a drop that arrives as an error part, cancelling the dropped stream", async () => {
    const reset = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
    const { model, calls } = fake([
      { parts: [...PRELUDE, { type: "error", error: reset }, { type: "finish", finishReason: "error", usage: {} }] },
      { parts: [...PRELUDE, ...ANSWER] },
    ]);
    const { parts, error } = await drain((await wrap(model).doStream({})).stream);
    assert.equal(error, undefined);
    assert.deepEqual(parts, [...PRELUDE, ...ANSWER]);
    assert.equal(calls.stream, 2);
    assert.equal(calls.cancelled, 1);
  });

  it("retries a call that rejects with a drop before its stream opens", async () => {
    const { model, calls } = fake([{ reject: terminated() }, { parts: [...PRELUDE, ...ANSWER] }]);
    const { parts } = await drain((await wrap(model).doStream({})).stream);
    assert.deepEqual(parts, [...PRELUDE, ...ANSWER]);
    assert.equal(calls.stream, 2);
  });

  it("passes other failures through untouched", async () => {
    const badRequest = Object.assign(new Error("Instructions are required"), { statusCode: 400 });
    const rejected = fake([{ reject: badRequest }]);
    await assert.rejects(wrap(rejected.model).doStream({}), (error) => error === badRequest);
    assert.equal(rejected.calls.stream, 1);

    const overloaded: Part = { type: "error", error: { type: "error", error: { code: "server_is_overloaded" } } };
    const streamed = fake([{ parts: [...PRELUDE, overloaded] }]);
    const { parts } = await drain((await wrap(streamed.model).doStream({})).stream);
    assert.deepEqual(parts, [...PRELUDE, overloaded]);
    assert.equal(streamed.calls.stream, 1);

    const broken = new Error("unexpected token in event stream");
    const failed = fake([{ parts: PRELUDE, thenFail: broken }]);
    const drained = await drain((await wrap(failed.model).doStream({})).stream);
    assert.deepEqual(drained.parts, PRELUDE);
    assert.equal(drained.error, broken);
    assert.equal(failed.calls.stream, 1);
    assert.deepEqual(warnings, []);
  });

  it("surfaces the last attempt as the provider sent it once the retries run out", async () => {
    const last = terminated();
    const { model, calls } = fake([
      { parts: PRELUDE, thenFail: terminated() },
      { reject: terminated() },
      { parts: [...PRELUDE, ...SILENT_REASONING], thenFail: last },
    ]);
    const { parts, error } = await drain((await wrap(model).doStream({})).stream);
    assert.deepEqual(parts, [...PRELUDE, ...SILENT_REASONING]);
    assert.equal(error, last);
    assert.equal(calls.stream, 3);
    assert.match(warnings.at(-1) ?? "", /still dropping after 2 retries/);
  });

  it("does not retry an aborted call", async () => {
    const controller = new AbortController();
    controller.abort();
    const failure = terminated();
    const { model, calls } = fake([{ parts: PRELUDE, thenFail: failure }, { parts: [...PRELUDE, ...ANSWER] }]);
    const { error } = await drain((await wrap(model).doStream({ abortSignal: controller.signal })).stream);
    assert.equal(error, failure);
    assert.equal(calls.stream, 1);
  });

  it("stops waiting and gives up when the call is aborted during the pause", async () => {
    const controller = new AbortController();
    const failure = terminated();
    const { model, calls } = fake([{ parts: PRELUDE, thenFail: failure }, { parts: [...PRELUDE, ...ANSWER] }]);
    const started = Date.now();
    const pending = wrap(model, [60_000]).doStream({ abortSignal: controller.signal });
    setTimeout(() => controller.abort(), 10);
    const { error } = await drain((await pending).stream);
    assert.equal(error, failure);
    assert.equal(calls.stream, 1);
    assert.ok(Date.now() - started < 5_000);
  });

  it("mirrors the inner model and passes doGenerate through", async () => {
    const { model, calls } = fake([]);
    const wrapped = wrap(model);
    assert.equal(wrapped.specificationVersion, "v3");
    assert.equal(wrapped.provider, "openai.responses");
    assert.equal(wrapped.modelId, "gpt-6.1-sol");
    assert.deepEqual(wrapped.supportedUrls, { "image/*": [] });
    assert.deepEqual(await wrapped.doGenerate({}), { content: [{ type: "text", text: "generated" }] });
    assert.equal(calls.generate, 1);
  });

  it("defaults to two retries", () => {
    assert.equal(RECONNECT_DELAYS_MS.length, 2);
  });
});

describe("isConnectionDrop", () => {
  it("recognizes undici's terminated body and socket errors anywhere on the cause chain", () => {
    assert.equal(isConnectionDrop(terminated()), true);
    assert.equal(isConnectionDrop(Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" })), true);
    assert.equal(isConnectionDrop(new Error("socket hang up")), true);
    assert.equal(
      isConnectionDrop(new Error("Cannot connect to API: other side closed", { cause: new Error("x") })),
      true,
    );
    assert.equal(isConnectionDrop(new Error("wrapped", { cause: terminated() })), true);
  });

  it("ignores aborts, other failures, and the bare word in a plain Error", () => {
    const abort = Object.assign(new Error("This operation was aborted"), { name: "AbortError", cause: terminated() });
    assert.equal(isConnectionDrop(abort), false);
    assert.equal(isConnectionDrop(new Error("terminated")), false);
    assert.equal(isConnectionDrop(Object.assign(new Error("Overloaded"), { statusCode: 529 })), false);
    assert.equal(isConnectionDrop("other side closed"), false);
    assert.equal(isConnectionDrop(null), false);
  });
});
