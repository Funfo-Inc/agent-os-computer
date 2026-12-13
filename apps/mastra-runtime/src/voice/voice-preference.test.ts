import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import type { RuntimeEnv } from "../config.js";
import { agentScopedSecretKey, loadRuntimeSecretStore, patchRuntimeSecrets } from "../secrets.js";
import { readTransferTargets, readVoiceModelPreference, readVoicePreference } from "./register.js";
import {
  DEFAULT_REALTIME_MODEL,
  DEFAULT_REALTIME_VOICE,
  isRealtimeModel,
  isRealtimeVoice,
  REALTIME_MODELS,
  REALTIME_VOICES,
} from "./realtime-session.js";

const SLUG = "voice-pref-agent";
const SCOPED_KEY = agentScopedSecretKey("VOICE_REALTIME_VOICE", SLUG);
const SCOPED_MODEL_KEY = agentScopedSecretKey("VOICE_REALTIME_MODEL", SLUG);

const roots: string[] = [];
afterEach(async () => {
  delete process.env[SCOPED_KEY];
  delete process.env[SCOPED_MODEL_KEY];
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function testEnv(): Promise<RuntimeEnv> {
  const root = await mkdtemp(join(tmpdir(), "voice-pref-test-"));
  roots.push(root);
  return {
    tenantId: "tenant-1",
    root,
    port: 8080,
    gatewaySecret: "gateway-secret",
    defaultModel: "openai/gpt-5.4-mini",
    sandboxIsolation: "none",
    auditIngestUrl: null,
    agentOsApiUrl: null,
    slack: { encryptionKey: null, publicBaseUrl: null },
  };
}

test("every offered voice is a realtime voice, and the default is offered", () => {
  for (const voice of REALTIME_VOICES) assert.ok(isRealtimeVoice(voice), voice);
  assert.ok((REALTIME_VOICES as readonly string[]).includes(DEFAULT_REALTIME_VOICE));
  assert.equal(isRealtimeVoice("hal9000"), false);
  assert.equal(isRealtimeVoice(null), false);
});

test("the preference key passes the voice namespace and round-trips via the env mirror", async () => {
  // The namespace validates keys by regex (secrets.ts) — if the preference key
  // ever falls out of it, every save starts throwing. Prove acceptance through
  // the real patch path, and prove the call path (readVoicePreference reads the
  // env mirror synchronously) sees the write immediately.
  const env = await testEnv();
  const store = await loadRuntimeSecretStore(env);

  assert.equal(readVoicePreference(SLUG), undefined);
  await patchRuntimeSecrets({
    env,
    store,
    namespace: "voice",
    patch: { [SCOPED_KEY]: "cedar" },
    source: "voice-preference-test",
  });
  assert.equal(readVoicePreference(SLUG), "cedar");

  // Clearing restores the default-voice behaviour (undefined, not "").
  await patchRuntimeSecrets({
    env,
    store,
    namespace: "voice",
    patch: { [SCOPED_KEY]: null },
    source: "voice-preference-test",
  });
  assert.equal(readVoicePreference(SLUG), undefined);
});

test("every offered model is a realtime model, and the default is offered", () => {
  for (const model of REALTIME_MODELS) assert.ok(isRealtimeModel(model), model);
  assert.ok((REALTIME_MODELS as readonly string[]).includes(DEFAULT_REALTIME_MODEL));
  assert.equal(isRealtimeModel("gpt-5.4"), false);
  assert.equal(isRealtimeModel(null), false);
});

test("the model preference key passes the voice namespace and round-trips via the env mirror", async () => {
  const env = await testEnv();
  const store = await loadRuntimeSecretStore(env);

  assert.equal(readVoiceModelPreference(SLUG), undefined);
  await patchRuntimeSecrets({
    env,
    store,
    namespace: "voice",
    patch: { [SCOPED_MODEL_KEY]: "gpt-realtime-2.1-mini" },
    source: "voice-preference-test",
  });
  assert.equal(readVoiceModelPreference(SLUG), "gpt-realtime-2.1-mini");

  // Clearing restores the default-model behaviour (undefined, not "").
  await patchRuntimeSecrets({
    env,
    store,
    namespace: "voice",
    patch: { [SCOPED_MODEL_KEY]: null },
    source: "voice-preference-test",
  });
  assert.equal(readVoiceModelPreference(SLUG), undefined);
});

test("a preference for one agent does not leak to another", async () => {
  const env = await testEnv();
  const store = await loadRuntimeSecretStore(env);
  await patchRuntimeSecrets({
    env,
    store,
    namespace: "voice",
    patch: { [SCOPED_KEY]: "ballad" },
    source: "voice-preference-test",
  });
  assert.equal(readVoicePreference("some-other-agent"), undefined);
});

test("the transfer list passes the voice namespace and round-trips via the env mirror", async () => {
  // Same trap as the preferences: a key the namespace regex does not know is
  // rejected on save, and the owner's transfer list would never persist.
  const key = agentScopedSecretKey("VOICE_TRANSFER_TARGETS", SLUG);
  const env = await testEnv();
  const store = await loadRuntimeSecretStore(env);
  try {
    assert.deepEqual(readTransferTargets(SLUG), []);
    await patchRuntimeSecrets({
      env,
      store,
      namespace: "voice",
      patch: { [key]: JSON.stringify([{ name: "Front desk", number: "+81312345678" }]) },
      source: "voice-preference-test",
    });
    assert.deepEqual(readTransferTargets(SLUG), [{ name: "Front desk", number: "+81312345678" }]);
  } finally {
    delete process.env[key];
  }
});
