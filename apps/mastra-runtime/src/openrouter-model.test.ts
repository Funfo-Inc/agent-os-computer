import assert from "node:assert/strict";
import { test } from "node:test";

import { EVAL_MODEL_PATTERN } from "./evals.js";
import { contextWindowForModel } from "./model-context.js";
import {
  OPENROUTER_MODEL_PATTERN,
  isOpenRouterModel,
  openRouterProviderOptions,
  parseOpenRouterModel,
} from "./openrouter-model.js";
import { sharedKeyForModel } from "./shared-key-policy.js";

const PINNED = "openrouter/deepseek/deepseek-v4.1-flash-1017@digitalocean";

test("an OpenRouter id splits into the router's id and an optional provider pin", () => {
  assert.deepEqual(parseOpenRouterModel(PINNED), {
    routerId: "openrouter/deepseek/deepseek-v4.1-flash-1017",
    provider: "digitalocean",
  });
  assert.deepEqual(parseOpenRouterModel("openrouter/deepseek/deepseek-v4.1-flash"), {
    routerId: "openrouter/deepseek/deepseek-v4.1-flash",
    provider: null,
  });
  // Provider tags with a region or variant, and model variants such as :batch.
  assert.deepEqual(openRouterProviderOptions("openrouter/deepseek/deepseek-v4.1-flash-1017@wafer/us"), {
    openrouter: { provider: { only: ["wafer/us"], allow_fallbacks: false } },
  });
  assert.equal(parseOpenRouterModel("openrouter/deepseek/deepseek-v4.1-flash-1017@deepinfra/fp8")?.provider, "deepinfra/fp8");
  assert.equal(parseOpenRouterModel("openrouter/deepseek/deepseek-v4.1-flash:batch")?.routerId, "openrouter/deepseek/deepseek-v4.1-flash:batch");
});

test("anything that is not a well-formed OpenRouter id is left alone", () => {
  for (const id of [
    "anthropic/claude-opus-5-5",
    "codex/gpt-6.1-terra",
    "openrouter/deepseek",
    "openrouter//deepseek-v4",
    "openrouter/deepseek/deepseek v4",
    "openrouter/deepseek/deepseek-v4@",
    "openrouter/deepseek/deepseek-v4@DigitalOcean",
    "openrouter/deepseek/deepseek-v4@digitalocean@other",
  ]) {
    assert.equal(parseOpenRouterModel(id), null, id);
    assert.equal(openRouterProviderOptions(id), undefined, id);
  }
  assert.equal(isOpenRouterModel("codex/gpt-6.1-terra"), false);
  assert.equal(isOpenRouterModel(PINNED), true);
});

test("a pin becomes OpenRouter's provider routing with no fallback; no pin, no options", () => {
  assert.deepEqual(openRouterProviderOptions(PINNED), {
    openrouter: { provider: { only: ["digitalocean"], allow_fallbacks: false } },
  });
  assert.equal(openRouterProviderOptions("openrouter/deepseek/deepseek-v4.1-flash-1017"), undefined);
});

test("evals accept OpenRouter ids exactly as the OpenRouter rule does, and still the provider ids", () => {
  const ids = [
    PINNED,
    "openrouter/deepseek/deepseek-v4.1-flash-1017",
    "openrouter/deepseek/deepseek-v4.1-flash:batch@deepinfra/fp8",
    "openrouter/deepseek",
    "openrouter/deepseek/deepseek-v4@DigitalOcean",
    "openrouter/deepseek/deepseek-v4@digitalocean@other",
    "openrouter/a/b/c",
  ];
  for (const id of ids) assert.equal(EVAL_MODEL_PATTERN.test(id), OPENROUTER_MODEL_PATTERN.test(id), id);
  for (const id of ["anthropic/claude-opus-5-5", "codex/gpt-6.1-terra", "deepseek/deepseek-v4-flash"]) {
    assert.ok(EVAL_MODEL_PATTERN.test(id), id);
  }
  assert.equal(EVAL_MODEL_PATTERN.test("unknown/model"), false);
});

test("an OpenRouter model spends the shared OpenRouter key, so its approval applies", () => {
  assert.equal(sharedKeyForModel(PINNED), "openrouter");
});

test("DeepSeek V4 through OpenRouter gets its 1M window; other OpenRouter models the default", () => {
  assert.equal(contextWindowForModel(PINNED), 1_000_000);
  assert.equal(contextWindowForModel("openrouter/some-lab/some-model"), 200_000);
});
