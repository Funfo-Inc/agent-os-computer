import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CODEX_FLAGSHIP_MODEL,
  CODEX_MINI_MODEL,
  codexEquivalentModel,
} from "@/lib/models/codex-migration";
import { KNOWN_MODEL_OPTIONS } from "@/lib/models/model-catalog";

// Connecting a ChatGPT subscription rewrites agents' models through this map,
// so a wrong entry silently changes which model a tenant's agents run on.

const codexIds = new Set(
  KNOWN_MODEL_OPTIONS.filter((option) => option.id.startsWith("codex/")).map((o) => o.id),
);

test("every mapping target is a model the picker actually offers", () => {
  // The two modules are meant to be kept in sync: mapping onto an id with no
  // card would leave an agent on a model the UI cannot even display as chosen
  // — which is how `codex/gpt-5.6-luna` came to be unselectable.
  const openAiIds = KNOWN_MODEL_OPTIONS.filter((o) => o.id.startsWith("openai/")).map((o) => o.id);
  for (const id of openAiIds) {
    const target = codexEquivalentModel(id);
    assert.ok(target, `${id} should map somewhere`);
    assert.ok(codexIds.has(target), `${id} maps to ${target}, which the picker does not offer`);
  }
  assert.ok(codexIds.has(CODEX_FLAGSHIP_MODEL));
  assert.ok(codexIds.has(CODEX_MINI_MODEL));
});

test("models the subscription serves keep their own tier", () => {
  // Including Luna: it is served on the subscription, so connecting one must
  // not quietly demote a Luna agent to the mini tier.
  assert.equal(codexEquivalentModel("openai/gpt-6.3-astra"), "codex/gpt-6.3-astra");
  assert.equal(codexEquivalentModel("openai/gpt-6.2-astra"), "codex/gpt-6.2-astra");
  assert.equal(codexEquivalentModel("openai/gpt-6.2-sol"), "codex/gpt-6.2-sol");
  assert.equal(codexEquivalentModel("openai/gpt-6-astra"), "codex/gpt-6-astra");
  assert.equal(codexEquivalentModel("openai/gpt-6.1-sol"), "codex/gpt-6.1-sol");
  assert.equal(codexEquivalentModel("openai/gpt-6.1-terra"), "codex/gpt-6.1-terra");
  assert.equal(codexEquivalentModel("openai/gpt-6-sol"), "codex/gpt-6-sol");
  assert.equal(codexEquivalentModel("openai/gpt-6-luna"), "codex/gpt-6-luna");
  assert.equal(codexEquivalentModel("openai/gpt-5.6-sol"), "codex/gpt-5.6-sol");
  assert.equal(codexEquivalentModel("openai/gpt-5.6-terra"), "codex/gpt-5.6-terra");
  assert.equal(codexEquivalentModel("openai/gpt-5.6-luna"), "codex/gpt-5.6-luna");
});

test("a GPT-5.5 agent moves to GPT-6 Sol, never onto codex 5.5", () => {
  // 5.5 left the picker, and the runtime budgets every codex id from a 1M
  // window, past 5.5's 272k input — so its successor tier, not 5.5 itself.
  assert.equal(codexEquivalentModel("openai/gpt-5.5"), "codex/gpt-6-sol");
});

test("everything else on the OpenAI lane falls to the mini tier", () => {
  assert.equal(codexEquivalentModel("openai/gpt-5.4"), CODEX_MINI_MODEL);
  assert.equal(codexEquivalentModel("openai/gpt-5.4-mini"), CODEX_MINI_MODEL);
  assert.equal(codexEquivalentModel("openai/some-future-model"), CODEX_MINI_MODEL);
});

test("models outside the OpenAI lane are left alone", () => {
  // Already on the subscription, or a provider the operator chose on purpose.
  for (const model of [
    "codex/gpt-5.6-sol",
    "codex/gpt-5.6-luna",
    "anthropic/claude-sonnet-4-6",
    "gemini/gemini-3-pro",
  ]) {
    assert.equal(codexEquivalentModel(model), null, `${model} must not be rewritten`);
  }
});

test("junk input is left alone rather than mapped", () => {
  for (const value of [null, undefined, "", "   ", 42, {}]) {
    assert.equal(codexEquivalentModel(value as string | null | undefined), null);
  }
});
