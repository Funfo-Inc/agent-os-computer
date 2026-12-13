import assert from "node:assert/strict";
import test from "node:test";

import {
  CODEX_INSTALL_COMMAND,
  CODEX_SIGN_IN_COMMAND,
  canContinue,
  ANTHROPIC_API_KEY,
  OPENAI_API_KEY,
  codexChoice,
  keyAlreadySaved,
  modelSource,
  planName,
} from "./provider-step";

// One test per row of the table in docs/plans/mac-first-launch.md, section 4.

test("Codex signed in to a ChatGPT plan is the one-click choice", () => {
  assert.deepEqual(codexChoice({ state: "plan", detail: null }), { kind: "plan" });
});

test("Codex signed in with an API key says so and gives the way back to a plan", () => {
  assert.deepEqual(codexChoice({ state: "other-sign-in", detail: null }), {
    kind: "api-key",
    commands: [CODEX_SIGN_IN_COMMAND],
  });
});

test("Codex installed and signed out gives the command to sign in", () => {
  assert.deepEqual(codexChoice({ state: "signed-out", detail: null }), {
    kind: "sign-in",
    commands: [CODEX_SIGN_IN_COMMAND],
  });
});

test("Codex not installed gives how to install it, then how to sign in", () => {
  assert.deepEqual(codexChoice({ state: "not-installed", detail: null }), {
    kind: "install",
    commands: [CODEX_INSTALL_COMMAND, CODEX_SIGN_IN_COMMAND],
  });
});

test("a check that failed carries its reason, or none", () => {
  assert.deepEqual(codexChoice({ state: "error", detail: " timed out " }), { kind: "error", detail: "timed out" });
  assert.deepEqual(codexChoice({ state: "error", detail: "  " }), { kind: "error", detail: null });
  assert.deepEqual(codexChoice({ state: "error", detail: null }), { kind: "error", detail: null });
});

const set = (over: Partial<Parameters<typeof modelSource>[0]> = {}) =>
  modelSource({ planOn: false, openaiKeySaved: false, anthropicKeySaved: false, ...over });

test("Continue needs the plan or a saved key; nothing else unlocks it", () => {
  assert.equal(canContinue(set()), false);
  assert.equal(canContinue(set({ planOn: true })), true);
  assert.equal(canContinue(set({ openaiKeySaved: true })), true);
  assert.equal(canContinue(set({ anthropicKeySaved: true })), true);
});

test("the agents run on one thing: the plan, else the OpenAI key, else the Anthropic key", () => {
  assert.equal(set(), null);
  assert.equal(set({ planOn: true, openaiKeySaved: true, anthropicKeySaved: true }), "plan");
  assert.equal(set({ openaiKeySaved: true, anthropicKeySaved: true }), "openai-key");
  // Only this one moves the agents onto Claude models.
  assert.equal(set({ anthropicKeySaved: true }), "anthropic-key");
  assert.equal(set({ planOn: true, anthropicKeySaved: true }), "plan");
});

test("a key saved earlier counts once the saved keys are known, and never before", () => {
  const saved = new Set([OPENAI_API_KEY]);
  assert.equal(keyAlreadySaved(saved, true, OPENAI_API_KEY), true);
  assert.equal(keyAlreadySaved(saved, true, ANTHROPIC_API_KEY), false);
  assert.equal(keyAlreadySaved(new Set([ANTHROPIC_API_KEY]), true, ANTHROPIC_API_KEY), true);
  assert.equal(keyAlreadySaved(saved, false, OPENAI_API_KEY), false);
  assert.equal(keyAlreadySaved(null, true, OPENAI_API_KEY), false);
});

test("a plan is named with its brand", () => {
  assert.equal(planName("ChatGPT", "pro"), "ChatGPT Pro");
  assert.equal(planName("Claude", "max"), "Claude Max");
  assert.equal(planName("ChatGPT", null), "ChatGPT");
  assert.equal(planName("ChatGPT", " "), "ChatGPT");
});
