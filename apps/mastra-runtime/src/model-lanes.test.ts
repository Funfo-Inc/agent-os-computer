import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { MODEL_LANES, laneFallbackCandidates, modelLane } from "./model-lanes.js";

describe("modelLane", () => {
  it("names the lane of a catalog model by its provider prefix", () => {
    assert.equal(modelLane("openai/gpt-5.6-terra"), "openai");
    assert.equal(modelLane("codex/gpt-5.6-luna"), "codex");
    assert.equal(modelLane("anthropic/claude-haiku-5-5"), "anthropic");
  });

  it("has no lane for a model the table doesn't list", () => {
    assert.equal(modelLane("openai/gpt-4o"), null);
    assert.equal(modelLane("gemini/gemini-3-pro"), null);
    assert.equal(modelLane("not-a-model"), null);
    assert.equal(modelLane(null), null);
    assert.equal(modelLane(undefined), null);
  });
});

describe("laneFallbackCandidates", () => {
  it("walks the rest of the lane strongest-first, skipping the model itself", () => {
    assert.deepEqual(laneFallbackCandidates("openai/gpt-5.6-terra"), [
      "openai/gpt-6.3-astra",
      "openai/gpt-6.2-astra",
      "openai/gpt-6.2-sol",
      "openai/gpt-6-astra",
      "openai/gpt-6.1-sol",
      "openai/gpt-6.1-terra",
      "openai/gpt-6-sol",
      "openai/gpt-6-luna",
      "openai/gpt-5.6-sol",
      "openai/gpt-5.6-luna",
    ]);
  });

  it("gives the strongest model the whole ladder below it", () => {
    assert.deepEqual(laneFallbackCandidates("anthropic/claude-fable-5-1"), [
      "anthropic/claude-opus-5-5",
      "anthropic/claude-sonnet-5-5",
      "anthropic/claude-haiku-5-5",
    ]);
  });

  it("gives the cheapest model the whole ladder above it", () => {
    assert.deepEqual(laneFallbackCandidates("codex/gpt-5.6-luna"), [
      "codex/gpt-6.3-astra",
      "codex/gpt-6.2-astra",
      "codex/gpt-6.2-sol",
      "codex/gpt-6-astra",
      "codex/gpt-6.1-sol",
      "codex/gpt-6.1-terra",
      "codex/gpt-6-sol",
      "codex/gpt-6-luna",
      "codex/gpt-5.6-sol",
      "codex/gpt-5.6-terra",
    ]);
  });

  it("never crosses lanes: codex candidates stay on the subscription", () => {
    for (const candidate of laneFallbackCandidates("codex/gpt-5.6-sol")) {
      assert.ok(candidate.startsWith("codex/"), candidate);
    }
  });

  it("is empty for a model outside the catalog", () => {
    assert.deepEqual(laneFallbackCandidates("openai/gpt-4o"), []);
    // Dropped from the picker 2026-09-23: agents still on them run as
    // before, just without a ladder to fall back on.
    assert.deepEqual(laneFallbackCandidates("openai/gpt-5.4-mini"), []);
    assert.deepEqual(laneFallbackCandidates("anthropic/claude-sonnet-4-6"), []);
    // Likewise, dropped 2026-11-05 for their 5.5 successors.
    assert.deepEqual(laneFallbackCandidates("anthropic/claude-sonnet-5"), []);
    assert.deepEqual(laneFallbackCandidates("anthropic/claude-haiku-4-5"), []);
    assert.deepEqual(laneFallbackCandidates(""), []);
    assert.deepEqual(laneFallbackCandidates(null), []);
  });

  it("tolerates surrounding whitespace in the stored id", () => {
    assert.deepEqual(laneFallbackCandidates("  anthropic/claude-sonnet-5-5 "), [
      "anthropic/claude-fable-5-1",
      "anthropic/claude-opus-5-5",
      "anthropic/claude-haiku-5-5",
    ]);
  });
});

describe("MODEL_LANES", () => {
  it("lists every model under its own lane prefix, with no duplicates", () => {
    for (const [lane, models] of Object.entries(MODEL_LANES)) {
      assert.equal(new Set(models).size, models.length, `${lane} repeats a model`);
      for (const model of models) {
        assert.ok(model.startsWith(`${lane}/`), `${model} is filed under ${lane}`);
      }
    }
  });
});
