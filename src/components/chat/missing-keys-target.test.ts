import assert from "node:assert/strict";
import test from "node:test";

import { missingKeysTarget } from "./missing-keys-target";

const OPENAI = "OPENAI_API_KEY";
const ANTHROPIC = "ANTHROPIC_API_KEY";
const ELEVENLABS = "ELEVENLABS_API_KEY";
const OPENROUTER = "OPENROUTER_API_KEY";

test("nothing missing goes nowhere", () => {
  assert.equal(missingKeysTarget({ local: true, missingKeys: [], modelKeys: new Set() }), null);
  assert.equal(missingKeysTarget({ local: false, missingKeys: [], modelKeys: new Set() }), null);
});

test("the cloud opens the first missing key's page: Providers for a model key, Keychain for a tool's", () => {
  assert.deepEqual(
    missingKeysTarget({ local: false, missingKeys: [OPENAI, ELEVENLABS], modelKeys: new Set([OPENAI]) }),
    { kind: "settings", item: "Providers", key: OPENAI },
  );
  assert.deepEqual(
    missingKeysTarget({ local: false, missingKeys: [ELEVENLABS, OPENAI], modelKeys: new Set([OPENAI]) }),
    { kind: "settings", item: "Keychain", key: ELEVENLABS },
  );
});

test("on a Mac, an agent with no model yet opens the model step", () => {
  assert.deepEqual(
    missingKeysTarget({ local: true, missingKeys: [OPENAI], modelKeys: new Set([OPENAI]) }),
    { kind: "model-step" },
  );
  assert.deepEqual(
    missingKeysTarget({ local: true, missingKeys: [OPENAI, ANTHROPIC], modelKeys: new Set([OPENAI, ANTHROPIC]) }),
    { kind: "model-step" },
  );
});

test("on a Mac, a key the model step has no box for opens Keychain on that key, not on the model's", () => {
  // Meeting Minutes Emma before a model is chosen: the model's key and ElevenLabs.
  assert.deepEqual(
    missingKeysTarget({ local: true, missingKeys: [OPENAI, ELEVENLABS], modelKeys: new Set([OPENAI]) }),
    { kind: "settings", item: "Keychain", key: ELEVENLABS },
  );
  assert.deepEqual(
    missingKeysTarget({ local: true, missingKeys: [ELEVENLABS], modelKeys: new Set() }),
    { kind: "settings", item: "Keychain", key: ELEVENLABS },
  );
});

test("on a Mac, another provider's model key opens Providers: the model step can't set it", () => {
  assert.deepEqual(
    missingKeysTarget({ local: true, missingKeys: [OPENROUTER], modelKeys: new Set([OPENROUTER]) }),
    { kind: "settings", item: "Providers", key: OPENROUTER },
  );
});

test("on a Mac, an OpenAI key only a tool needs opens Providers: the agents have a model", () => {
  // Agents on a ChatGPT plan, one of them with a tool that needs an OpenAI key.
  assert.deepEqual(
    missingKeysTarget({ local: true, missingKeys: [OPENAI], modelKeys: new Set() }),
    { kind: "settings", item: "Providers", key: OPENAI },
  );
});
