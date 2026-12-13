import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_LEADER_MODEL, DEFAULT_MASTRA_MODEL, DEFAULT_SPECIALIST_MODEL } from "@/lib/mastra/default-agents";
import { KNOWN_MODEL_OPTIONS } from "@/lib/models/model-catalog";
import { SPECIALIST_TEMPLATES } from "@/lib/specialists/templates";

import { ANTHROPIC_DEFAULT_MODEL, anthropicEquivalentModel, anthropicMoveDecision } from "./anthropic-equivalent";

const offered = new Set(KNOWN_MODEL_OPTIONS.map((option) => option.id));

test("an OpenAI model has an Anthropic stand-in of the same tier", () => {
  assert.equal(anthropicEquivalentModel("openai/gpt-6.3-astra"), "anthropic/claude-fable-5-1");
  assert.equal(anthropicEquivalentModel("openai/gpt-6.2-astra"), "anthropic/claude-fable-5-1");
  assert.equal(anthropicEquivalentModel("openai/gpt-6.2-sol"), "anthropic/claude-opus-5-5");
  assert.equal(anthropicEquivalentModel("openai/gpt-6.1-terra"), "anthropic/claude-sonnet-5-5");
  assert.equal(anthropicEquivalentModel("openai/gpt-6-luna"), "anthropic/claude-haiku-5-5");
  assert.equal(anthropicEquivalentModel(" openai/gpt-5.6-sol "), "anthropic/claude-opus-5-5");
});

test("an OpenAI model with no tier in its name gets the balanced default", () => {
  assert.equal(anthropicEquivalentModel("openai/gpt-5.5"), ANTHROPIC_DEFAULT_MODEL);
  assert.equal(ANTHROPIC_DEFAULT_MODEL, "anthropic/claude-sonnet-5-5");
});

test("a model somebody chose on another provider is left alone", () => {
  assert.equal(anthropicEquivalentModel("anthropic/claude-haiku-5-5"), null);
  assert.equal(anthropicEquivalentModel("codex/gpt-6.1-terra"), null);
  assert.equal(anthropicEquivalentModel(""), null);
  assert.equal(anthropicEquivalentModel(null), null);
});

test("every model we seed, and every OpenAI model in the picker, maps to a model the picker offers", () => {
  const seeded = [DEFAULT_LEADER_MODEL, DEFAULT_MASTRA_MODEL, DEFAULT_SPECIALIST_MODEL, ...SPECIALIST_TEMPLATES.map((template) => template.model)];
  const openai = KNOWN_MODEL_OPTIONS.map((option) => option.id).filter((id) => id.startsWith("openai/"));
  for (const model of [...seeded, ...openai]) {
    const standIn = anthropicEquivalentModel(model);
    assert.ok(standIn && offered.has(standIn), `${model} → ${standIn}`);
  }
});

test("agents move onto Anthropic models only when the Anthropic key is the one way to run", () => {
  const decide = (over: Partial<Parameters<typeof anthropicMoveDecision>[0]> = {}) =>
    anthropicMoveDecision({ anthropicKeySaved: true, openaiKeySaved: false, chatgptConnected: false, ...over });
  assert.equal(decide(), "move");
  assert.equal(decide({ anthropicKeySaved: false }), "no-anthropic-key");
  // The agents already run: the Anthropic key is one more key.
  assert.equal(decide({ openaiKeySaved: true }), "has-openai");
  assert.equal(decide({ chatgptConnected: true }), "has-openai");
});
