import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  DEFAULT_CONTEXT_WINDOW_TOKENS,
  contextBudgetForModel,
  contextWindowForModel,
} from "./model-context.js";

describe("contextWindowForModel", () => {
  it("resolves each family's window, most specific prefix first", () => {
    assert.equal(contextWindowForModel("anthropic/claude-sonnet-4-6"), 1_000_000);
    assert.equal(contextWindowForModel("anthropic/claude-opus-4-7"), 1_000_000);
    // Haiku 4.5 is the 200k exception inside the anthropic/ prefix; 5.5 isn't.
    assert.equal(contextWindowForModel("anthropic/claude-haiku-4-5"), 200_000);
    assert.equal(contextWindowForModel("anthropic/claude-haiku-5-5"), 1_000_000);
    assert.equal(contextWindowForModel("openai/gpt-5.6-sol"), 1_000_000);
    // The subscription window comes from the Codex catalog's ceiling for the
    // models offered (GPT-6 / GPT-6.1 / GPT-6.2 / GPT-6.3 / GPT-5.6): 872k input + 128k output = 1M.
    assert.equal(contextWindowForModel("codex/gpt-6.3-astra"), 1_000_000);
    assert.equal(contextWindowForModel("codex/gpt-6.2-astra"), 1_000_000);
    assert.equal(contextWindowForModel("codex/gpt-6.2-sol"), 1_000_000);
    assert.equal(contextWindowForModel("codex/gpt-6-astra"), 1_000_000);
    assert.equal(contextWindowForModel("codex/gpt-6.1-sol"), 1_000_000);
    assert.equal(contextWindowForModel("codex/gpt-6.1-terra"), 1_000_000);
    assert.equal(contextWindowForModel("codex/gpt-6-luna"), 1_000_000);
    assert.equal(contextWindowForModel("codex/gpt-5.6-sol"), 1_000_000);
    assert.equal(contextWindowForModel("codex/gpt-5.6-terra"), 1_000_000);
    assert.equal(contextWindowForModel("gemini/gemini-2.5-pro"), 1_000_000);
  });

  it("falls back to the smallest deployed window for unknown ids", () => {
    // Resolving too small only trims history earlier; too large could blow
    // a real window — so unknown must map to the floor.
    assert.equal(contextWindowForModel("mystery/model-x"), DEFAULT_CONTEXT_WINDOW_TOKENS);
    assert.equal(contextWindowForModel(""), DEFAULT_CONTEXT_WINDOW_TOKENS);
    assert.equal(contextWindowForModel(null), DEFAULT_CONTEXT_WINDOW_TOKENS);
    assert.equal(contextWindowForModel(undefined), DEFAULT_CONTEXT_WINDOW_TOKENS);
  });

  it("is case- and whitespace-tolerant", () => {
    assert.equal(contextWindowForModel("  Anthropic/Claude-Haiku-4-5 "), 200_000);
  });
});

describe("contextBudgetForModel", () => {
  it("is half the model's window", () => {
    assert.equal(contextBudgetForModel("anthropic/claude-opus-4-7"), 500_000);
    assert.equal(contextBudgetForModel("anthropic/claude-haiku-4-5"), 100_000);
    assert.equal(contextBudgetForModel("openai/gpt-5.4-mini"), 500_000);
    assert.equal(contextBudgetForModel("codex/gpt-6-astra"), 500_000);
    assert.equal(contextBudgetForModel("codex/gpt-5.6-terra"), 500_000);
    assert.equal(contextBudgetForModel("unknown/model"), DEFAULT_CONTEXT_WINDOW_TOKENS / 2);
  });

  it("gives every 1M-window model the same 500k budget, Haiku 4.5 excepted", () => {
    for (const model of [
      "anthropic/claude-fable-5-1",
      "anthropic/claude-opus-5-5",
      "anthropic/claude-sonnet-5-5",
      "anthropic/claude-haiku-5-5",
      "anthropic/claude-sonnet-5",
      "openai/gpt-6-astra",
      "openai/gpt-5.6-sol",
      "codex/gpt-6-sol",
      "codex/gpt-5.6-luna",
      "gemini/gemini-3-pro",
    ]) {
      assert.equal(contextBudgetForModel(model), 500_000, model);
    }
    // Haiku 4.5's window is 200k with no 1M option.
    assert.equal(contextBudgetForModel("anthropic/claude-haiku-4-5"), 100_000);
  });
});
