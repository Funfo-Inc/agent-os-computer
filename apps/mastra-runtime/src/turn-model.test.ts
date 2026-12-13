import assert from "node:assert/strict";
import { test } from "node:test";

import { AGENTOS_TURN_KEY, TurnBinding } from "./agentos-turns.js";
import {
  RETRY_ON_NEXT_MODEL_KEY,
  TURN_MODEL_KEY,
  chatModel,
  evalCandidateModel,
  runModel,
  runModelOf,
  turnModel,
} from "./eval-model.js";

function context(values: Record<string, unknown>) {
  return { get: (key: string) => values[key] };
}

function turn(agentSlug: string, model: unknown, extra: Record<string, unknown> = {}) {
  return context({
    [AGENTOS_TURN_KEY]: new TurnBinding({ turnId: "turn-1", agentSlug, conversationKey: "client:c1" }),
    [TURN_MODEL_KEY]: model,
    ...extra,
  });
}

test("a turn that names a model runs its own agent on it", () => {
  assert.equal(turnModel(turn("gina", "anthropic/claude-sonnet-5-5"), "gina"), "anthropic/claude-sonnet-5-5");
  assert.equal(turnModel(turn("gina", "openai/gpt-6.1-sol"), "gina"), "openai/gpt-6.1-sol");
  assert.equal(runModel(turn("gina", "openai/gpt-6-luna"), "gina"), "openai/gpt-6-luna");
});

test("an agent the turn hands work to keeps its own model", () => {
  assert.equal(turnModel(turn("gina", "openai/gpt-6-luna"), "researcher"), null);
  assert.equal(runModel(turn("gina", "openai/gpt-6-luna"), "researcher"), null);
});

test("a model outside the agent computer's own keys is not taken", () => {
  for (const model of [
    "codex/gpt-6.1-sol",
    "openrouter/deepseek/deepseek-v4",
    "gpt-6.1-sol",
    "openai/",
    "openai/gpt 6",
    "",
    null,
    undefined,
    42,
  ]) {
    assert.equal(turnModel(turn("gina", model), "gina"), null, String(model));
  }
});

test("a run that is not an Agent OS turn has no turn model", () => {
  assert.equal(turnModel(context({ [TURN_MODEL_KEY]: "openai/gpt-6-luna" }), "gina"), null);
  assert.equal(turnModel(undefined, "gina"), null);
});

test("a test's candidate model comes before a turn's", () => {
  const both = turn("gina", "openai/gpt-6-luna", {
    eval_real_run: true,
    eval_target_slug: "gina",
    eval_candidate_model: "anthropic/claude-opus-5-5",
  });
  assert.equal(evalCandidateModel(both, "gina"), "anthropic/claude-opus-5-5");
  assert.equal(runModel(both, "gina"), "anthropic/claude-opus-5-5");
});

test("a second attempt at a failed channel turn starts one step down the agent's lane", () => {
  const retry = context({ [RETRY_ON_NEXT_MODEL_KEY]: "support" });
  assert.equal(chatModel(retry, "support", "codex/gpt-6.1-sol"), "codex/gpt-6.3-astra");
  assert.equal(chatModel(retry, "support", "codex/gpt-6.3-astra"), "codex/gpt-6.2-astra");
  assert.equal(runModelOf(retry, "support", "openai/gpt-6.1-sol"), "openai/gpt-6.3-astra");
  // An agent the retrying one hands work to keeps its own model.
  assert.equal(chatModel(retry, "researcher", "codex/gpt-6.1-sol"), "codex/gpt-6.1-sol");
  // A model with no lane has nowhere to step to.
  assert.equal(chatModel(retry, "support", "custom/my-model"), "custom/my-model");
  // Any other run is on the agent's own model.
  assert.equal(chatModel(context({}), "support", "codex/gpt-6.1-sol"), "codex/gpt-6.1-sol");
  assert.equal(chatModel(undefined, "support", "codex/gpt-6.1-sol"), "codex/gpt-6.1-sol");
});

test("a second attempt steps down from the model its turn named", () => {
  const retried = turn("gina", "openai/gpt-6-astra", { [RETRY_ON_NEXT_MODEL_KEY]: "gina" });
  assert.equal(chatModel(retried, "gina", "anthropic/claude-sonnet-5-5"), "openai/gpt-6.3-astra");
});

test("a test's candidate model is never stepped down", () => {
  const evaluated = context({
    eval_real_run: true,
    eval_target_slug: "gina",
    eval_candidate_model: "anthropic/claude-opus-5-5",
    [RETRY_ON_NEXT_MODEL_KEY]: "gina",
  });
  assert.equal(runModelOf(evaluated, "gina", "codex/gpt-6.1-sol"), "anthropic/claude-opus-5-5");
});
