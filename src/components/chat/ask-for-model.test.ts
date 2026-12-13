import assert from "node:assert/strict";
import { test } from "node:test";

import { shouldAskForModelFirst } from "./ask-for-model";

const noKeys = new Set<string>();

test("a local edition asks for a model when the agent's key is known to be missing", () => {
  assert.equal(
    shouldAskForModelFirst({ local: true, model: "openai/gpt-6.1-sol", setKeys: noKeys, ready: true }),
    true,
  );
});

test("a key that is set sends as usual", () => {
  assert.equal(
    shouldAskForModelFirst({
      local: true,
      model: "openai/gpt-6.1-sol",
      setKeys: new Set(["OPENAI_API_KEY"]),
      ready: true,
    }),
    false,
  );
});

test("an unknown status sends as usual: nobody is stopped over a slow read", () => {
  assert.equal(
    shouldAskForModelFirst({ local: true, model: "openai/gpt-6.1-sol", setKeys: null, ready: false }),
    false,
  );
  assert.equal(
    shouldAskForModelFirst({ local: true, model: "openai/gpt-6.1-sol", setKeys: noKeys, ready: false }),
    false,
  );
});

test("a model on the ChatGPT plan needs no key", () => {
  assert.equal(
    shouldAskForModelFirst({ local: true, model: "codex/gpt-6.1-sol", setKeys: noKeys, ready: true }),
    false,
  );
});

test("the cloud never holds a message back", () => {
  assert.equal(
    shouldAskForModelFirst({ local: false, model: "openai/gpt-6.1-sol", setKeys: noKeys, ready: true }),
    false,
  );
});
