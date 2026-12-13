import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CODEX_FALLBACK_ENV_KEY, codexFallbackModel } from "./codex-model.js";

function env(value: string | undefined): NodeJS.ProcessEnv {
  return value === undefined ? {} : { [CODEX_FALLBACK_ENV_KEY]: value };
}

describe("codexFallbackModel", () => {
  it("returns null when unset", () => {
    assert.equal(codexFallbackModel(env(undefined)), null);
  });

  it("returns null for a blank / whitespace-only value", () => {
    assert.equal(codexFallbackModel(env("")), null);
    assert.equal(codexFallbackModel(env("   ")), null);
  });

  it("rejects a codex/* value (shares the exhausted subscription quota)", () => {
    assert.equal(codexFallbackModel(env("codex/gpt-5.5")), null);
  });

  it("rejects a malformed model id", () => {
    assert.equal(codexFallbackModel(env("not-a-model")), null);
    assert.equal(codexFallbackModel(env("openai/")), null);
    assert.equal(codexFallbackModel(env("/gpt-5.4")), null);
  });

  it("accepts a well-formed API-key model and trims surrounding whitespace", () => {
    assert.equal(codexFallbackModel(env("openai/gpt-5.4-mini")), "openai/gpt-5.4-mini");
    assert.equal(codexFallbackModel(env("anthropic/claude-haiku-4-5")), "anthropic/claude-haiku-4-5");
    assert.equal(codexFallbackModel(env("  openai/gpt-5.4-mini  ")), "openai/gpt-5.4-mini");
  });
});
