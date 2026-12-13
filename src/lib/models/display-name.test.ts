import assert from "node:assert/strict";
import { test } from "node:test";

import { formatModelDisplayName } from "@/lib/models/display-name";
import { KNOWN_MODEL_OPTIONS } from "@/lib/models/model-catalog";

test("the provider prefix is stripped for display", () => {
  assert.equal(formatModelDisplayName("openai/gpt-5.6-sol"), "gpt-5.6-sol");
  assert.equal(formatModelDisplayName("anthropic/claude-opus-4-7"), "claude-opus-4-7");
  // Nothing to strip, nothing lost.
  assert.equal(formatModelDisplayName("OpenAI"), "OpenAI");
  assert.equal(formatModelDisplayName("openai/"), "openai/");
  assert.equal(formatModelDisplayName(null), "");
});

test("the codex prefix is kept — it is the lane, not noise", () => {
  // Same underlying model, entirely different arrangement: one runs on the
  // ChatGPT subscription, the other bills the OpenAI API key. The prefix is
  // the only thing telling them apart, so codex ids display whole.
  assert.equal(formatModelDisplayName("codex/gpt-5.6-sol"), "codex/gpt-5.6-sol");
  assert.equal(formatModelDisplayName("  CODEX/gpt-5.4  "), "CODEX/gpt-5.4");
  assert.notEqual(
    formatModelDisplayName("codex/gpt-5.6-sol"),
    formatModelDisplayName("openai/gpt-5.6-sol"),
  );
});

test("every catalog model with no API key keeps its prefix on display", () => {
  // `envKey: ""` means "no API key — runs on the connected subscription".
  // Those must not display as plain API models, so their id survives whole;
  // a new subscription lane added to the catalog trips this until
  // formatModelDisplayName learns to keep its prefix too.
  for (const option of KNOWN_MODEL_OPTIONS) {
    assert.equal(
      formatModelDisplayName(option.id) === option.id,
      option.envKey === "",
      `${option.id} display name disagrees with its envKey`,
    );
  }
});
