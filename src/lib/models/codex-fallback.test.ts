import assert from "node:assert/strict";
import { test } from "node:test";

import { normalizeCodexFallbackModel } from "./codex-fallback";

test("null / empty clears the fallback", () => {
  assert.deepEqual(normalizeCodexFallbackModel(null), { ok: true, model: null });
  assert.deepEqual(normalizeCodexFallbackModel(undefined), { ok: true, model: null });
  assert.deepEqual(normalizeCodexFallbackModel(""), { ok: true, model: null });
  assert.deepEqual(normalizeCodexFallbackModel("   "), { ok: true, model: null });
});

test("rejects a codex/* fallback", () => {
  const res = normalizeCodexFallbackModel("codex/gpt-5.5");
  assert.equal(res.ok, false);
});

test("rejects a malformed model id", () => {
  assert.equal(normalizeCodexFallbackModel("not-a-model").ok, false);
  assert.equal(normalizeCodexFallbackModel("openai/").ok, false);
});

test("rejects a non-string input", () => {
  assert.equal(normalizeCodexFallbackModel(42).ok, false);
});

test("accepts and trims a well-formed API-key model", () => {
  assert.deepEqual(normalizeCodexFallbackModel("openai/gpt-5.4-mini"), {
    ok: true,
    model: "openai/gpt-5.4-mini",
  });
  assert.deepEqual(normalizeCodexFallbackModel("  anthropic/claude-haiku-4-5  "), {
    ok: true,
    model: "anthropic/claude-haiku-4-5",
  });
});
