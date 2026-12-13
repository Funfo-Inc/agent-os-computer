import assert from "node:assert/strict";
import { test } from "node:test";

import { dictionaries } from "@/lib/i18n/dictionary";

import {
  AI_TRAINING_CHECKBOX,
  AI_TRAINING_NOTE,
  AI_TRAINING_QUESTION,
  GOOGLE_DATA_LANES,
  aiTrainingConfirmed,
  needsAiTrainingConfirm,
  runsOnPersonalAiPlan,
} from "./ai-training-confirm";
import { CONNECTION_LANES } from "./lanes";

test("only ChatGPT-plan models count as a personal AI plan", () => {
  assert.equal(runsOnPersonalAiPlan("codex/gpt-6.1-sol"), true);
  assert.equal(runsOnPersonalAiPlan("openai/gpt-6.1-sol"), false);
  assert.equal(runsOnPersonalAiPlan("anthropic/claude-opus-5-5"), false);
  assert.equal(runsOnPersonalAiPlan(null), false);
  assert.equal(runsOnPersonalAiPlan(undefined), false);
});

test("every Google lane asks on a personal plan, and nothing else does", () => {
  for (const lane of GOOGLE_DATA_LANES) {
    assert.equal(needsAiTrainingConfirm(lane, "codex/gpt-6.1-sol"), true, lane);
    assert.equal(needsAiTrainingConfirm(lane, "openai/gpt-6.1-sol"), false, lane);
  }
  assert.equal(needsAiTrainingConfirm("github", "codex/gpt-6.1-sol"), false);
  assert.equal(needsAiTrainingConfirm("linkedin", "codex/gpt-6.1-sol"), false);
});

test("the Google lane list names real lanes", () => {
  const ids = new Set(CONNECTION_LANES.map((lane) => lane.id as string));
  for (const lane of GOOGLE_DATA_LANES) assert.ok(ids.has(lane), lane);
});

test("only an explicit true confirms", () => {
  assert.equal(aiTrainingConfirmed({ aiTrainingOff: true }), true);
  assert.equal(aiTrainingConfirmed({ aiTrainingOff: "true" }), false);
  assert.equal(aiTrainingConfirmed({}), false);
});

test("the card's strings are translated", () => {
  for (const locale of ["ja", "zh-CN"] as const) {
    for (const key of [AI_TRAINING_NOTE, AI_TRAINING_CHECKBOX, AI_TRAINING_QUESTION]) {
      assert.ok((dictionaries[locale] as Record<string, string>)[key], `${locale}: ${key}`);
    }
  }
});
