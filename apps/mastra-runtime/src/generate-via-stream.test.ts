import assert from "node:assert/strict";
import { test } from "node:test";

import { collectGenerateResult, withGenerateViaStream } from "./generate-via-stream.js";

type Part = { type: string; [field: string]: unknown };

function streamOf(parts: Part[]): ReadableStream<Part> {
  return new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
}

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 3, reasoning: 2 },
};

test("a streamed call folds into a generate result: blocks in start order, tool calls whole, the finish part", async () => {
  const result = await collectGenerateResult({
    stream: streamOf([
      { type: "stream-start", warnings: [{ type: "other", message: "w" }] },
      { type: "response-metadata", id: "resp_1", modelId: "gpt-x" },
      { type: "reasoning-start", id: "r" },
      { type: "reasoning-delta", id: "r", delta: "thinking " },
      { type: "reasoning-delta", id: "r", delta: "hard" },
      { type: "reasoning-end", id: "r", providerMetadata: { openai: { itemId: "rs_1" } } },
      { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: "Hello" },
      { type: "text-delta", id: "t", delta: ", Bob" },
      { type: "text-end", id: "t" },
      { type: "tool-input-start", id: "c1", toolName: "lookup" },
      { type: "tool-input-delta", id: "c1", delta: '{"q":' },
      { type: "tool-input-end", id: "c1" },
      { type: "tool-call", toolCallId: "c1", toolName: "lookup", input: '{"q":1}' },
      { type: "raw", rawValue: {} },
      { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage, providerMetadata: { openai: { responseId: "resp_1" } } },
    ]),
    response: { headers: { "x-request-id": "abc" } },
  });
  assert.deepEqual(result.content, [
    { type: "reasoning", text: "thinking hard", providerMetadata: { openai: { itemId: "rs_1" } } },
    { type: "text", text: "Hello, Bob" },
    { type: "tool-call", toolCallId: "c1", toolName: "lookup", input: '{"q":1}' },
  ]);
  assert.deepEqual(result.finishReason, { unified: "tool-calls", raw: "tool_calls" });
  assert.deepEqual(result.usage, usage);
  assert.deepEqual(result.providerMetadata, { openai: { responseId: "resp_1" } });
  assert.deepEqual(result.response, { id: "resp_1", modelId: "gpt-x", headers: { "x-request-id": "abc" } });
  assert.deepEqual(result.warnings, [{ type: "other", message: "w" }]);
});

test("an error part throws, as the non-streaming call would have", async () => {
  await assert.rejects(
    collectGenerateResult({ stream: streamOf([{ type: "stream-start", warnings: [] }, { type: "error", error: new Error("Bad Request") }]) }),
    /Bad Request/,
  );
});

test("an error part carrying a provider's object says what the provider said", async () => {
  const refusal = {
    type: "error",
    sequence_number: 3,
    error: { type: "invalid_request", code: "cyber_policy", message: "This content was flagged." },
  };
  await assert.rejects(collectGenerateResult({ stream: streamOf([{ type: "error", error: refusal }]) }), (error: Error) => {
    assert.equal(error.message, "cyber_policy: This content was flagged.");
    assert.equal(error.cause, refusal);
    return true;
  });
});

test("a stream with no finish part still returns a result", async () => {
  const result = await collectGenerateResult({ stream: streamOf([{ type: "text-delta", id: "t", delta: "hi" }]) });
  assert.deepEqual(result.content, [{ type: "text", text: "hi" }]);
  assert.deepEqual(result.finishReason, { unified: "other", raw: undefined });
});

test("the wrapped model answers doGenerate by streaming and never calls the inner doGenerate", async () => {
  let streamed = 0;
  const inner = {
    specificationVersion: "v3",
    provider: "openai.responses",
    modelId: "gpt-x",
    supportedUrls: { "image/*": [/^https:/] },
    doGenerate: async (_options: unknown) => {
      throw new Error("Bad Request");
    },
    doStream: async (_options: unknown) => {
      streamed += 1;
      return { stream: streamOf([{ type: "text-delta", id: "t", delta: "ok" }, { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage }]) };
    },
  };
  const model = withGenerateViaStream(inner);
  assert.equal(model.specificationVersion, "v3");
  assert.equal(model.modelId, "gpt-x");
  assert.equal(model.supportedUrls, inner.supportedUrls);
  const result = (await model.doGenerate({})) as { content: unknown[] };
  assert.deepEqual(result.content, [{ type: "text", text: "ok" }]);
  assert.equal(streamed, 1);
});
