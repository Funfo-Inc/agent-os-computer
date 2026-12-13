import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ADAPTIVE_MAX_OUTPUT_TOKENS,
  BUDGET_THINKING_TOKENS,
  THINKING_BINDING_BETA,
  anthropicThinking,
  shapeAnthropicCall,
  usesAdaptiveThinking,
  usesPreservedThinking,
  withAnthropicRequestShape,
  withAutomaticPromptCache,
  withThinkingBlockBinding,
} from "./anthropic-request.js";
import type { LaneLanguageModel } from "./lane-fallback-model.js";
import { MODEL_LANES } from "./model-lanes.js";

describe("usesAdaptiveThinking", () => {
  it("is true for the models that reject a thinking budget", () => {
    for (const model of [
      "anthropic/claude-fable-5-1",
      "anthropic/claude-opus-5-5",
      "anthropic/claude-sonnet-5-5",
      "anthropic/claude-haiku-5-5",
      "anthropic/claude-sonnet-5",
      "anthropic/claude-opus-5",
      "anthropic/claude-opus-4-8",
      "anthropic/claude-opus-4-7",
      "anthropic/claude-opus-4-6",
      "anthropic/claude-sonnet-4-6",
      "  Anthropic/Claude-Fable-5  ",
    ]) {
      assert.equal(usesAdaptiveThinking(model), true, model);
    }
  });

  it("is false for Haiku 4.5, older Claude, dated 4.0 ids and other providers", () => {
    for (const model of [
      "anthropic/claude-haiku-4-5",
      "anthropic/claude-haiku-4-5-20251001",
      "anthropic/claude-sonnet-4-5",
      "anthropic/claude-opus-4-5-20251101",
      "anthropic/claude-opus-4-20250514",
      "anthropic/claude-opus-4-1",
      "anthropic/claude-3-7-sonnet-20250219",
      "openai/gpt-6-astra",
      "claude-fable-5-1",
    ]) {
      assert.equal(usesAdaptiveThinking(model), false, model);
    }
  });

  it("covers every Anthropic model on the lane", () => {
    for (const model of MODEL_LANES.anthropic ?? []) {
      assert.equal(usesAdaptiveThinking(model), true, model);
    }
  });
});

describe("usesPreservedThinking", () => {
  it("names the models that bind thinking blocks to the conversation", () => {
    assert.equal(usesPreservedThinking("anthropic/claude-fable-5-1"), true);
    assert.equal(usesPreservedThinking("anthropic/claude-opus-5-5"), true);
    assert.equal(usesPreservedThinking("anthropic/claude-mythos-5-1"), true);
    assert.equal(usesPreservedThinking("anthropic/claude-sonnet-5-5"), true);
    assert.equal(usesPreservedThinking("anthropic/claude-haiku-5-5"), true);
    assert.equal(usesPreservedThinking("anthropic/claude-sonnet-5"), false);
    assert.equal(usesPreservedThinking("anthropic/claude-opus-5"), false);
    assert.equal(usesPreservedThinking("anthropic/claude-haiku-4-5"), false);
  });

  it("covers every Anthropic model on the lane", () => {
    for (const model of MODEL_LANES.anthropic ?? []) {
      assert.equal(usesPreservedThinking(model), true, model);
    }
  });
});

describe("anthropicThinking", () => {
  it("is adaptive with streamed summaries, or a budget for Haiku 4.5", () => {
    for (const model of ["anthropic/claude-sonnet-5-5", "anthropic/claude-haiku-5-5"]) {
      assert.deepEqual(anthropicThinking(model), { type: "adaptive", display: "summarized" }, model);
    }
    assert.deepEqual(anthropicThinking("anthropic/claude-haiku-4-5"), {
      type: "enabled",
      budgetTokens: BUDGET_THINKING_TOKENS,
    });
  });
});

describe("shapeAnthropicCall", () => {
  it("replaces the caller's thinking with the model's own, keeping other options", () => {
    const shaped = shapeAnthropicCall("anthropic/claude-haiku-4-5", {
      prompt: [],
      providerOptions: {
        anthropic: { thinking: { type: "adaptive", display: "summarized" }, sendReasoning: true },
        openai: { store: false },
      },
    });
    assert.deepEqual(shaped.providerOptions, {
      anthropic: { thinking: { type: "enabled", budgetTokens: BUDGET_THINKING_TOKENS }, sendReasoning: true },
      openai: { store: false },
    });
    assert.equal(shaped.maxOutputTokens, undefined);
    assert.equal(shaped.headers, undefined);
    assert.deepEqual(shaped.prompt, []);
  });

  it("gives adaptive models output room unless the call set a limit", () => {
    assert.equal(shapeAnthropicCall("anthropic/claude-haiku-5-5", {}).maxOutputTokens, ADAPTIVE_MAX_OUTPUT_TOKENS);
    assert.equal(shapeAnthropicCall("anthropic/claude-sonnet-5-5", {}).maxOutputTokens, ADAPTIVE_MAX_OUTPUT_TOKENS);
    assert.equal(shapeAnthropicCall("anthropic/claude-sonnet-5-5", { maxOutputTokens: 900 }).maxOutputTokens, 900);
  });

  it("adds the binding beta for preserved-thinking models, merged once with existing betas", () => {
    const shaped = shapeAnthropicCall("anthropic/claude-fable-5-1", {
      headers: { "x-thread-id": "t1", "anthropic-beta": `context-1m, ${THINKING_BINDING_BETA}` },
    });
    assert.deepEqual(shaped.headers, {
      "x-thread-id": "t1",
      "anthropic-beta": `context-1m,${THINKING_BINDING_BETA}`,
    });
    assert.equal(shapeAnthropicCall("anthropic/claude-sonnet-5", {}).headers, undefined);
  });

  it("does not mutate the caller's options", () => {
    const options = { providerOptions: { anthropic: { sendReasoning: true } } };
    shapeAnthropicCall("anthropic/claude-opus-5-5", options);
    assert.deepEqual(options, { providerOptions: { anthropic: { sendReasoning: true } } });
  });
});

describe("withThinkingBlockBinding", () => {
  const url = new URL("https://api.anthropic.com/v1/messages");
  const headers = { "anthropic-beta": `context-1m, ${THINKING_BINDING_BETA}` };
  const adaptive = JSON.stringify({
    model: "claude-sonnet-5-5",
    stream: true,
    thinking: { type: "adaptive", display: "summarized" },
    messages: [{ role: "user", content: "hi" }],
  });

  it("asks a request with the beta to drop stale blocks, changing nothing else", () => {
    const init = { method: "POST", headers, body: adaptive };
    const patched = withThinkingBlockBinding(url, init);
    assert.deepEqual(JSON.parse(patched?.body as string), {
      model: "claude-sonnet-5-5",
      stream: true,
      thinking: {
        type: "adaptive",
        display: "summarized",
        block_binding: { prefix_mismatch_behavior: "drop_block" },
      },
      messages: [{ role: "user", content: "hi" }],
    });
    assert.equal(patched?.method, "POST");
    assert.equal(patched?.headers, headers);
    assert.equal(init.body, adaptive, "the caller's init is left alone");
  });

  it("reads the beta from every header form fetch accepts", () => {
    for (const form of [new Headers(headers), Object.entries(headers), { "Anthropic-Beta": THINKING_BINDING_BETA }]) {
      const patched = withThinkingBlockBinding(url, { headers: form, body: adaptive });
      assert.match(patched?.body as string, /block_binding/);
    }
  });

  it("passes everything else through as the same object", () => {
    const cases: Array<[URL | null, RequestInit | undefined]> = [
      [url, undefined],
      [null, { headers, body: adaptive }],
      // Not the Messages endpoint, or not Anthropic.
      [new URL("https://api.openai.com/v1/responses"), { headers, body: adaptive }],
      [new URL("https://api.anthropic.com/v1/models"), { headers, body: adaptive }],
      // No beta: the field would be a 400.
      [url, { body: adaptive }],
      [url, { headers: { "anthropic-beta": "context-1m" }, body: adaptive }],
      // Budget thinking takes no binding, and neither does a body we can't read.
      [url, { headers, body: JSON.stringify({ thinking: { type: "enabled", budget_tokens: 2048 } }) }],
      [url, { headers, body: JSON.stringify({ messages: [] }) }],
      [url, { headers, body: "null" }],
      [url, { headers, body: "not json" }],
      [url, { headers, body: new Uint8Array() }],
    ];
    for (const [target, init] of cases) {
      assert.equal(withThinkingBlockBinding(target, init), init, `${target} ${String(init?.body)}`);
    }
  });
});

describe("withAutomaticPromptCache", () => {
  const url = new URL("https://api.anthropic.com/v1/messages");
  const headers = { "anthropic-beta": THINKING_BINDING_BETA };
  const withTools = JSON.stringify({
    model: "claude-haiku-5-5",
    stream: true,
    system: [{ type: "text", text: "You are Sana." }],
    tools: [{ name: "group_post", input_schema: { type: "object" } }],
    messages: [{ role: "user", content: "hi" }],
  });

  it("turns caching on for a request that offers tools, changing nothing else", () => {
    const init = { method: "POST", headers, body: withTools };
    const patched = withAutomaticPromptCache(url, init);
    assert.deepEqual(JSON.parse(patched?.body as string), {
      ...JSON.parse(withTools),
      cache_control: { type: "ephemeral" },
    });
    assert.equal(patched?.method, "POST");
    assert.equal(patched?.headers, headers);
    assert.equal(init.body, withTools, "the caller's init is left alone");
  });

  it("keeps the thinking binding on the same request", () => {
    const adaptive = JSON.stringify({ ...JSON.parse(withTools), thinking: { type: "adaptive" } });
    const patched = withAutomaticPromptCache(url, withThinkingBlockBinding(url, { headers, body: adaptive }));
    const body = JSON.parse(patched?.body as string);
    assert.deepEqual(body.cache_control, { type: "ephemeral" });
    assert.deepEqual(body.thinking.block_binding, { prefix_mismatch_behavior: "drop_block" });
  });

  it("passes everything else through as the same object", () => {
    const cases: Array<[URL | null, RequestInit | undefined]> = [
      [url, undefined],
      [null, { body: withTools }],
      // Not the Messages endpoint, or not Anthropic.
      [new URL("https://api.openai.com/v1/responses"), { body: withTools }],
      [new URL("https://api.anthropic.com/v1/messages/count_tokens"), { body: withTools }],
      // No tools, so no step after this one: the eval judge.
      [url, { body: JSON.stringify({ messages: [{ role: "user", content: "grade this" }] }) }],
      [url, { body: JSON.stringify({ tools: [], messages: [] }) }],
      // A body we can't read.
      [url, { body: "null" }],
      [url, { body: "not json" }],
      [url, { body: new Uint8Array() }],
    ];
    for (const [target, init] of cases) {
      assert.equal(withAutomaticPromptCache(target, init), init, `${target} ${String(init?.body)}`);
    }
  });
});

describe("withAnthropicRequestShape", () => {
  it("shapes both call paths with the wrapped model's own id and keeps its identity", async () => {
    const seen: unknown[] = [];
    const inner = {
      specificationVersion: "v2",
      provider: "anthropic",
      modelId: "claude-haiku-4-5",
      supportedUrls: { "image/*": [] },
      doGenerate(options: unknown) {
        seen.push(options);
        return Promise.resolve("generated");
      },
      doStream(options: unknown) {
        seen.push(options);
        return Promise.resolve("streamed");
      },
    };
    const wrapped = withAnthropicRequestShape(
      inner as unknown as LaneLanguageModel,
      "anthropic/claude-haiku-4-5",
    ) as unknown as typeof inner;
    assert.equal(wrapped.modelId, "claude-haiku-4-5");
    assert.equal(wrapped.specificationVersion, "v2");
    assert.deepEqual(wrapped.supportedUrls, { "image/*": [] });
    const adaptive = { providerOptions: { anthropic: { thinking: { type: "adaptive" } } } };
    assert.equal(await wrapped.doStream(adaptive), "streamed");
    assert.equal(await wrapped.doGenerate(adaptive), "generated");
    for (const options of seen) {
      assert.deepEqual((options as { providerOptions: unknown }).providerOptions, {
        anthropic: { thinking: { type: "enabled", budgetTokens: BUDGET_THINKING_TOKENS } },
      });
    }
  });
});
