import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_OCR_MODEL, laneOrderFor, looksUnseen, ocrModelFor } from "./ocr-lane";

// The decisions that make lane inheritance safe: which model reads the page,
// which credential is tried (and in which order), and whether a lane's answer
// proves it actually saw the file. All pure, so they are testable without a
// network or a runtime env.

test("the OCR model follows a codex or openai agent", () => {
  assert.deepEqual(ocrModelFor("codex/gpt-5.6-sol"), { modelId: "gpt-5.6-sol", inherited: true });
  assert.deepEqual(ocrModelFor("openai/gpt-5.5"), { modelId: "gpt-5.5", inherited: true });
  assert.deepEqual(ocrModelFor("  codex/gpt-5.6-terra "), { modelId: "gpt-5.6-terra", inherited: true });
});

test("other providers, an empty id, and no agent model all read with the default", () => {
  for (const agentModel of ["anthropic/claude-sonnet-4-6", "google/gemini-2.5-pro", "codex/", "openai/", "", null, undefined]) {
    assert.deepEqual(ocrModelFor(agentModel), { modelId: DEFAULT_OCR_MODEL, inherited: false }, String(agentModel));
  }
});

test("a codex agent spends its subscription first, key second, both on its own model, default last", () => {
  assert.deepEqual(
    laneOrderFor({ agentModel: "codex/gpt-5.6-sol", hasApiKey: true, hasRuntimeEnv: true }),
    [
      { id: "subscription", modelId: "gpt-5.6-sol" },
      { id: "api-key", modelId: "gpt-5.6-sol" },
      { id: "api-key", modelId: DEFAULT_OCR_MODEL },
    ],
  );
});

test("an agent already on the default model gets no duplicate last-resort lane", () => {
  assert.deepEqual(
    laneOrderFor({ agentModel: "codex/gpt-5.6-terra", hasApiKey: true, hasRuntimeEnv: true }),
    [
      { id: "subscription", modelId: DEFAULT_OCR_MODEL },
      { id: "api-key", modelId: DEFAULT_OCR_MODEL },
    ],
  );
});

test("a key-based openai agent never silently spends the subscription and reads with its own model", () => {
  assert.deepEqual(
    laneOrderFor({ agentModel: "openai/gpt-5.5", hasApiKey: true, hasRuntimeEnv: true }),
    [
      { id: "api-key", modelId: "gpt-5.5" },
      { id: "api-key", modelId: DEFAULT_OCR_MODEL },
    ],
  );
});

test("an agent on another provider reads with the default model on the key", () => {
  assert.deepEqual(
    laneOrderFor({ agentModel: "anthropic/claude-sonnet-4-6", hasApiKey: true, hasRuntimeEnv: true }),
    [{ id: "api-key", modelId: DEFAULT_OCR_MODEL }],
  );
});

test("a codex agent still runs when the key is absent", () => {
  assert.deepEqual(
    laneOrderFor({ agentModel: "codex/gpt-5.5", hasApiKey: false, hasRuntimeEnv: true }),
    [{ id: "subscription", modelId: "gpt-5.5" }],
  );
});

test("no runtime env drops the subscription lane rather than throwing", () => {
  assert.deepEqual(
    laneOrderFor({ agentModel: "codex/gpt-5.5", hasApiKey: true, hasRuntimeEnv: false }),
    [
      { id: "api-key", modelId: "gpt-5.5" },
      { id: "api-key", modelId: DEFAULT_OCR_MODEL },
    ],
  );
});

test("no lanes at all when nothing is configured", () => {
  assert.deepEqual(
    laneOrderFor({ agentModel: null, hasApiKey: false, hasRuntimeEnv: false }),
    [],
  );
  assert.deepEqual(
    laneOrderFor({ agentModel: undefined, hasApiKey: false, hasRuntimeEnv: true }),
    [],
  );
});

test("looksUnseen catches short refusals and empty results without diagnosing their cause", () => {
  assert.equal(looksUnseen(""), true);
  assert.equal(looksUnseen("   \n "), true);
  assert.equal(looksUnseen("[no text]"), true);
  assert.equal(looksUnseen("  [NO TEXT]  "), true);
  assert.equal(looksUnseen("I don't see any image attached to this message."), true);
  assert.equal(looksUnseen("No file was provided."), true);
});

test("looksUnseen does not discard a real transcript", () => {
  assert.equal(looksUnseen("株式会社山田商事\n請求額 ¥123,456"), false);
  assert.equal(looksUnseen("[illegible]"), false);
  // A transcript that merely mentions the word "image" is still a transcript.
  assert.equal(
    looksUnseen(
      "Figure 1: no image data was recorded for this sample, per the caption printed under the table on the invoice page, which continues below with the remittance details.",
    ),
    false,
  );
});
