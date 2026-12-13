import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { SensitiveDataFilter } from "@mastra/observability";

import {
  CHANNEL_RENDER_CONTEXT_KEY,
  INSTRUCTIONS_PREVIEW_CHARS,
  MAX_ATTRIBUTE_CHARS,
  MAX_PAYLOAD_CHARS,
  PROMPT_ECHO_INPUT_CHARS,
  PROMPT_ECHO_SPAN_TYPES,
  slimToolDefinitions,
  SpanAttributeTrimmer,
  stripChannelRenderContext,
  trimSpanAttributes,
  trimSpanPayload,
} from "./span-attribute-trim.js";

/**
 * The measured problem: `attributes.instructions` was ~16 KB duplicated onto
 * every span — 62% of all span bytes on one busy computer — while being fully
 * recoverable from the span's own `resolvedVersionId`. These pin that it goes
 * away, that genuinely diagnostic fields do not, and that the processor is
 * safe on the shapes Mastra can hand it.
 */

const longPrompt = "You are a helpful agent. ".repeat(800); // ~20 KB

describe("trimSpanAttributes", () => {
  it("replaces a long instructions blob with a preview plus its length", () => {
    const out = trimSpanAttributes({ instructions: longPrompt, conversationId: "t1" });
    const kept = out.instructions as string;
    assert.ok(kept.startsWith(longPrompt.slice(0, INSTRUCTIONS_PREVIEW_CHARS)));
    assert.match(kept, /…\[truncated \d+ chars\]$/);
    assert.equal(out.instructionsChars, longPrompt.length);
    // The identity fields a reader needs are untouched.
    assert.equal(out.conversationId, "t1");
    // And the win is real.
    assert.ok(JSON.stringify(out).length < 500, "trimmed attrs should be small");
  });

  it("leaves a short instructions value exactly as-is", () => {
    const attrs: Record<string, unknown> = { instructions: "be brief" };
    const out = trimSpanAttributes(attrs);
    assert.equal(out, attrs, "unchanged bags keep their identity");
    assert.equal(out.instructions, "be brief");
    assert.equal(out.instructionsChars, undefined);
  });

  it("caps other oversized string attributes but keeps normal ones whole", () => {
    const big = "x".repeat(MAX_ATTRIBUTE_CHARS + 500);
    const out = trimSpanAttributes({ availableTools: "read,write,search", blob: big });
    assert.equal(out.availableTools, "read,write,search");
    assert.match(out.blob as string, /^x{2000}…\[truncated 500 chars\]$/);
  });

  it("does not disturb non-string attributes", () => {
    const attrs = { success: true, count: 7, nested: { a: 1 }, missing: null };
    const out = trimSpanAttributes(attrs);
    assert.equal(out, attrs);
    assert.deepEqual(out, { success: true, count: 7, nested: { a: 1 }, missing: null });
  });
});

describe("SpanAttributeTrimmer", () => {
  const proc = new SpanAttributeTrimmer();

  it("trims a span's attributes in place", () => {
    const span = { attributes: { instructions: longPrompt }, input: "keep me" };
    const out = proc.process(span as never) as unknown as typeof span;
    assert.equal(out, span, "returns the same span");
    assert.ok((span.attributes.instructions as string).length < 300);
    // A payload within the cap is evidence — kept byte-for-byte.
    assert.equal(span.input, "keep me");
  });

  it("passes through spans with nothing to trim", () => {
    const span = { attributes: { conversationId: "t1" } };
    assert.equal(proc.process(span as never), span);
  });

  it("survives the shapes Mastra can hand it", () => {
    assert.equal(proc.process(undefined), undefined);
    for (const attributes of [null, undefined, "nope", [1, 2, 3]]) {
      const span = { attributes };
      assert.equal(proc.process(span as never), span, `attributes=${JSON.stringify(attributes)}`);
    }
  });

  it("shuts down cleanly", async () => {
    await proc.shutdown();
  });
});

/**
 * The flood-day incident (2026-08-31): LLM-step spans carrying ~550 KB inputs
 * — the whole conversation plus a multi-MB tool-reference blob — every step,
 * every run, until the store's autocheckpoint could not fit its budget and
 * the DuckDB instance went fatal mid-serving. These pin that such payloads
 * are bounded at write time, and that ordinary spans are untouched.
 */
describe("trimSpanPayload", () => {
  it("keeps payloads within the cap untouched", () => {
    assert.equal(trimSpanPayload("short", MAX_PAYLOAD_CHARS), null);
    assert.equal(trimSpanPayload({ messages: ["small"] }, MAX_PAYLOAD_CHARS), null);
    assert.equal(trimSpanPayload(null, MAX_PAYLOAD_CHARS), null);
    assert.equal(trimSpanPayload(undefined, MAX_PAYLOAD_CHARS), null);
  });

  it("caps an oversized string keeping head and tail", () => {
    const value = `HEAD${"x".repeat(2000)}TAIL`;
    const out = trimSpanPayload(value, 1000);
    assert.ok(out);
    assert.equal(out.originalChars, value.length);
    assert.ok(out.value.startsWith("HEAD"));
    assert.ok(out.value.endsWith("TAIL"));
    assert.match(out.value, /…\[trimmed \d+ chars\]…/);
    assert.ok(out.value.length < value.length);
  });

  it("caps an oversized object via its serialized form", () => {
    const value = { messages: [{ role: "system", content: "y".repeat(3000) }] };
    const out = trimSpanPayload(value, 1000);
    assert.ok(out);
    assert.equal(out.originalChars, JSON.stringify(value).length);
    assert.ok(out.value.startsWith('{"messages"'));
  });

  it("leaves unserializable payloads alone rather than guessing", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    assert.equal(trimSpanPayload(circular, 10), null);
  });
});

describe("SpanAttributeTrimmer payload capping", () => {
  it("caps giant input/output in place and records the original sizes", () => {
    const proc = new SpanAttributeTrimmer({ maxPayloadChars: 1000 });
    const bigInput = { messages: [{ content: "z".repeat(5000) }] };
    const inputChars = JSON.stringify(bigInput).length;
    const span = {
      attributes: { conversationId: "t1" },
      input: bigInput,
      output: "w".repeat(2000),
    };
    const out = proc.process(span as never) as unknown as typeof span;
    assert.equal(out, span);
    assert.match(span.input as unknown as string, /…\[trimmed \d+ chars\]…/);
    assert.match(span.output as unknown as string, /…\[trimmed \d+ chars\]…/);
    const attributes = span.attributes as Record<string, unknown>;
    assert.equal(attributes.inputChars, inputChars);
    assert.equal(attributes.outputChars, 2000);
    assert.equal(attributes.conversationId, "t1");
  });

  it("creates the attributes bag when a capped span has none", () => {
    const proc = new SpanAttributeTrimmer({ maxPayloadChars: 100 });
    const span: { input: string; attributes?: unknown } = { input: "q".repeat(500) };
    proc.process(span as never);
    assert.equal((span.attributes as Record<string, unknown>).inputChars, 500);
  });

  it("defaults to a cap far above any normal span", () => {
    const proc = new SpanAttributeTrimmer();
    const span = { input: "n".repeat(10_000), attributes: {} };
    proc.process(span as never);
    assert.equal(span.input, "n".repeat(10_000), "10 KB is normal, not pathological");
  });

  it("leaves a capped span alone on its second pass", () => {
    // Mastra runs the processors on the same live span at start AND at end.
    // The capped value is a few chars over the cap (the marker), so a naive
    // second pass cut it again and overwrote the recorded original size.
    const proc = new SpanAttributeTrimmer({ maxPayloadChars: 1000 });
    const span = { input: "r".repeat(50_000), attributes: {} as Record<string, unknown> };
    proc.process(span as never);
    const afterStart = span.input;
    proc.process(span as never);
    assert.equal(span.input, afterStart);
    assert.equal(span.attributes.inputChars, 50_000);
    assert.equal((span.input.match(/…\[trimmed/g) ?? []).length, 1);
  });
});

describe("prompt-echo spans", () => {
  // One computer, 5 days to 2026-10-19: processor/skill/workspace span inputs were
  // 5.5 GiB of 6.2 GiB of span input, each a copy of the step's prompt.
  const prompt = { messages: [{ role: "user", content: "p".repeat(40_000) }] };
  const promptChars = JSON.stringify(prompt).length;

  for (const type of PROMPT_ECHO_SPAN_TYPES) {
    it(`keeps only a preview of a ${type} span's input`, () => {
      const proc = new SpanAttributeTrimmer();
      const span = { type, input: prompt, output: "o".repeat(5000), attributes: {} as Record<string, unknown> };
      proc.process(span as never);
      assert.ok((span.input as unknown as string).length < PROMPT_ECHO_INPUT_CHARS + 40);
      assert.equal(span.attributes.inputChars, promptChars);
      // Output is the span's own result; it stays on the ordinary cap.
      assert.equal(span.output, "o".repeat(5000));
    });
  }

  it("leaves the model step's own prompt on the ordinary cap", () => {
    const proc = new SpanAttributeTrimmer();
    const span = { type: "model_step", input: prompt, attributes: {} };
    proc.process(span as never);
    assert.equal(span.input, prompt);
  });

  it("never raises the cap above a smaller configured one", () => {
    const proc = new SpanAttributeTrimmer({ maxPayloadChars: 1024 });
    const span = { type: "processor_run", input: "q".repeat(1500), attributes: {} };
    proc.process(span as never);
    assert.match(span.input, /…\[trimmed \d+ chars\]…/);
  });
});

describe("tool definitions on model inference spans", () => {
  const tools = Array.from({ length: 40 }, (_, i) => ({
    type: "function",
    name: `tool_${i}`,
    description: "d".repeat(400),
    parameters: { type: "object", properties: { q: { type: "string", description: "x".repeat(600) } } },
  }));

  it("keeps which tools were offered, not their schemas", () => {
    const proc = new SpanAttributeTrimmer();
    const span = { type: "model_inference", attributes: { tools, model: "gpt-x" } as Record<string, unknown> };
    proc.process(span as never);
    assert.deepEqual(span.attributes.tools, tools.map(({ type, name }) => ({ type, name })));
    assert.equal(span.attributes.toolsChars, JSON.stringify(tools).length);
    assert.equal(span.attributes.model, "gpt-x");
  });

  it("keeps a provider tool's id", () => {
    const out = slimToolDefinitions({
      tools: [{ type: "provider-defined", name: "web_search", id: "anthropic.web_search_20250305", args: "a".repeat(3000) }],
    });
    assert.deepEqual(out.tools, [
      { type: "provider-defined", name: "web_search", id: "anthropic.web_search_20250305" },
    ]);
  });

  it("leaves the generation span's definitions and small lists whole", () => {
    const proc = new SpanAttributeTrimmer();
    const generation = { type: "model_generation", attributes: { tools } as Record<string, unknown> };
    proc.process(generation as never);
    assert.equal(generation.attributes.tools, tools);
    const small = [{ type: "function", name: "read" }];
    const inference = { type: "model_inference", attributes: { tools: small } as Record<string, unknown> };
    proc.process(inference as never);
    assert.equal(inference.attributes.tools, small);
  });
});

describe("channel render context on spans", () => {
  // What a Lark/Slack run's span carried: the live adapters, secrets and all.
  const channelSpan = () => ({
    attributes: {},
    requestContext: {
      channel: { platform: "lark" },
      [CHANNEL_RENDER_CONTEXT_KEY]: {
        adapter: {
          appSecret: "lark-app-secret",
          signingSecret: "slack-signing-secret",
          tokenClientCache: new Map([["xoxb-bot-token", {}]]),
        },
      },
    } as Record<string, unknown>,
  });

  it("survives the full export pipeline as a marker, secrets gone", () => {
    const span = channelSpan();
    const filtered = new SensitiveDataFilter().process(span as never) ?? span;
    const out = new SpanAttributeTrimmer().process(filtered as never) as unknown as ReturnType<typeof channelSpan>;
    assert.equal(out.requestContext[CHANNEL_RENDER_CONTEXT_KEY], "[channel render context omitted]");
    assert.deepEqual(out.requestContext.channel, { platform: "lark" }, "the rest of the context is kept");
    const exported = JSON.stringify(out);
    for (const secret of ["lark-app-secret", "slack-signing-secret", "xoxb-bot-token"]) {
      assert.ok(!exported.includes(secret), secret);
    }
  });

  it("leaves a span without one untouched", () => {
    const span = { requestContext: { channel: { platform: "line" } } };
    const before = span.requestContext;
    stripChannelRenderContext(span);
    assert.equal(span.requestContext, before);
  });
});
