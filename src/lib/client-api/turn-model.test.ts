import assert from "node:assert/strict";
import { test } from "node:test";

import { API_KEY_MODEL_GROUPS } from "@/lib/models/model-catalog";

import { requestableModel } from "./model-prices";
import { parsePostMessage } from "./request";
import { TURN_MODEL_MIN_RUNTIME, modelKeyMissing, modelNeedsUpdate } from "./turn-model-rules";
import { listPublicModelPrices } from "./usage-rules";

const MESSAGE = {
  conversation: { kind: "group", title: "Shinjuku" },
  message: { id: "m_881", text: "@Gina what is on today?", author: { id: "u_42", name: "Tanaka" }, created_at: "2026-11-23T09:12:00+09:00" },
  mentions: ["gina"],
};

function parsed(model: unknown) {
  return parsePostMessage(model === undefined ? MESSAGE : { ...MESSAGE, model });
}

test("a message without a model leaves each agent on its own", () => {
  for (const model of [undefined, null]) {
    const result = parsed(model);
    assert.ok(result.ok);
    assert.equal(result.input.model, null);
  }
});

test("a message may ask for any model the price list has, by its id there", () => {
  for (const { id } of listPublicModelPrices().models) {
    const result = parsed(id);
    assert.ok(result.ok, id);
    assert.equal(result.input.model, id);
  }
});

test("anything else is refused before a turn exists", () => {
  for (const model of [
    "gpt-6.1-sol", // no provider
    "openai/gpt-6-1-sol", // the agent computer's spelling, not the list's
    "OpenAI/gpt-6.1-sol",
    "openai/gpt-9-new", // no price, so no cost to report
    "codex/gpt-6.1-sol", // a person's ChatGPT plan is not the client's to spend
    "openrouter/deepseek/deepseek-v4",
    "",
    42,
    ["openai/gpt-6.1-sol"],
  ]) {
    const result = parsed(model);
    assert.equal(result.ok, false, String(model));
    if (!result.ok) {
      assert.equal(result.status, 400);
      assert.equal(result.code, "invalid_request");
      assert.match(result.message, /GET \/models/);
    }
  }
});

test("every model an API key can run can be asked for", () => {
  const unlisted = API_KEY_MODEL_GROUPS.flatMap((group) => group.options)
    .map((option) => option.id)
    .filter((id) => (id.startsWith("openai/") || id.startsWith("anthropic/")) && !requestableModel(id));
  assert.deepEqual(unlisted, []);
});

test("an agent computer too old to read a turn's model refuses one", () => {
  assert.equal(TURN_MODEL_MIN_RUNTIME, "0.310.0");
  assert.equal(modelNeedsUpdate("ghcr.io/example/mastra-runtime:0.309.0-5a295bf"), true);
  assert.equal(modelNeedsUpdate("ghcr.io/example/mastra-runtime:0.99.0-abc1234"), true);
  assert.equal(modelNeedsUpdate("ghcr.io/example/mastra-runtime:0.310.0-cd495bb"), false);
  assert.equal(modelNeedsUpdate("ghcr.io/example/mastra-runtime:1.0.0-abc1234"), false);
  // A version that cannot be read is not held against the message.
  assert.equal(modelNeedsUpdate("ghcr.io/example/mastra-runtime:latest"), false);
  assert.equal(modelNeedsUpdate(null), false);
});

test("a model whose key the agent computer lacks is refused, when its keys could be read", () => {
  assert.equal(modelKeyMissing("ANTHROPIC_API_KEY", new Set(["OPENAI_API_KEY"])), true);
  assert.equal(modelKeyMissing("OPENAI_API_KEY", new Set(["OPENAI_API_KEY"])), false);
  // Asleep, so unread: the message goes through and the agent computer decides.
  assert.equal(modelKeyMissing("ANTHROPIC_API_KEY", null), false);
  assert.equal(modelKeyMissing(null, new Set()), false);
});
