import assert from "node:assert/strict";
import { test } from "node:test";

import { agentScopedRuntimeSecretKey } from "@/lib/api/runtime-secret-keys";
import {
  collectKeyRequirements,
  modelKeyStatus,
  RUNTIME_KEY_USAGE_BY_KEY,
  unmetKeyRequirements,
} from "@/lib/models/provider-keys";

// What an unmet requirement MEANS: an agent that cannot do its job until
// someone sets a workspace key. Everything downstream — the keychain's amber
// dot and "Needed by" line, the chat missing-keys notice, the shell rail
// button — is that verdict rendered, so a key nobody is actually blocked on
// must never reach it.

const SALESFORCE_AGENT = {
  id: "salesforce-c639fcc9",
  name: "Salesforce Data Specialist",
  model: null,
  toolNames: ["sf_pull_auth"],
};

test("an agent with sf_pull_auth still declares the Salesforce key as a dependency", () => {
  // The key stays listed so the keychain can say what reads it — being
  // optional is about blocking, not about hiding the relationship.
  const reqs = collectKeyRequirements([SALESFORCE_AGENT]);
  const sf = reqs.find((r) => r.usage.key === "SFDX_AUTH_URL");
  assert.ok(sf, "sf_pull_auth should map to SFDX_AUTH_URL");
  assert.deepEqual(
    sf.agents.map((a) => a.name),
    ["Salesforce Data Specialist"],
  );
});

test("the Salesforce key never reads as missing — the org is connected per agent", () => {
  const reqs = collectKeyRequirements([SALESFORCE_AGENT]);
  // Nothing set anywhere: no workspace key, no per-agent key. Before the
  // `optional` flag this was an amber "Needed by" pointing at the workspace
  // key, which is the one place the user is NOT supposed to fix it.
  assert.deepEqual(unmetKeyRequirements(reqs, new Set()), []);
  assert.equal(RUNTIME_KEY_USAGE_BY_KEY.get("SFDX_AUTH_URL")?.optional, true);
});

test("a genuinely required key still reads as missing", () => {
  // The guard has to stay narrow: text_to_speech has no per-agent lane, so an
  // unset OPENAI_API_KEY does block the agent and must still warn.
  const reqs = collectKeyRequirements([
    { id: "voice-1", name: "Voice", model: null, toolNames: ["text_to_speech"] },
  ]);
  const unmet = unmetKeyRequirements(reqs, new Set());
  assert.deepEqual(
    unmet.map((r) => r.usage.key),
    ["OPENAI_API_KEY"],
  );
  // ...and stops warning once the workspace key exists.
  assert.deepEqual(unmetKeyRequirements(reqs, new Set(["OPENAI_API_KEY"])), []);
});

test("a per-agent key covers only the agent that holds it", () => {
  // The Exa lane's rule, unchanged by the optional flag: an agent with its own
  // key drops out of the warning while its keyless peers stay in it.
  const agents = [
    { id: "exa-research-a1", name: "Researcher", model: null, toolNames: ["exa_web_search"] },
    { id: "exa-research-b2", name: "Analyst", model: null, toolNames: ["exa_web_search"] },
  ];
  const reqs = collectKeyRequirements(agents);
  const covered = new Set([agentScopedRuntimeSecretKey("EXA_API_KEY", "exa-research-a1")]);
  const unmet = unmetKeyRequirements(reqs, covered);
  assert.deepEqual(
    unmet.flatMap((r) => r.agents.map((a) => a.name)),
    ["Analyst"],
  );
});

test("a model's key reads as set or missing once the status is known", () => {
  const set = modelKeyStatus("anthropic/claude-sonnet-5-5", new Set(["ANTHROPIC_API_KEY"]), true);
  assert.equal(set?.state, "set");
  assert.equal(set?.usage.provider, "Anthropic");
  assert.equal(
    modelKeyStatus("anthropic/claude-sonnet-5-5", new Set(["OPENAI_API_KEY"]), true)?.state,
    "missing",
  );
  // Nothing set at all is a real answer, not an unknown one.
  assert.equal(modelKeyStatus("openai/gpt-6.1-terra", new Set(), true)?.state, "missing");
});

test("a model's key is never called missing on a guess", () => {
  // Loading: `keys` can already hold an empty set while `ready` is false.
  assert.equal(modelKeyStatus("anthropic/claude-haiku-5-5", new Set(), false)?.state, "unknown");
  // Asleep or unreachable computer.
  assert.equal(modelKeyStatus("anthropic/claude-haiku-5-5", null, false)?.state, "unknown");
  assert.equal(modelKeyStatus("anthropic/claude-haiku-5-5", null, true)?.state, "unknown");
});

test("a model with no key to set has no key status", () => {
  const keys = new Set<string>();
  assert.equal(modelKeyStatus("codex/gpt-6.1-terra", keys, true), null);
  assert.equal(modelKeyStatus("mystery/model-x", keys, true), null);
  assert.equal(modelKeyStatus("", keys, true), null);
  assert.equal(modelKeyStatus(null, keys, true), null);
});

test("an OpenRouter model needs the OpenRouter key, like the agent computer says", () => {
  // The runtime bills `openrouter/<vendor>/<model>` to the shared OpenRouter
  // key (shared-key-policy.ts `sharedKeyForModel`); the warnings must agree.
  const model = "openrouter/deepseek/deepseek-v4.1-flash-1017@morph/fp8";
  assert.equal(modelKeyStatus(model, new Set(), true)?.state, "missing");
  assert.equal(modelKeyStatus(model, new Set(["OPENROUTER_API_KEY"]), true)?.state, "set");
  const unmet = unmetKeyRequirements(
    collectKeyRequirements([{ id: "sakura-1", name: "Sakura", model, toolNames: [] }]),
    new Set(),
  );
  assert.deepEqual(unmet.map((r) => r.usage.key), ["OPENROUTER_API_KEY"]);
});

test("a video agent needs the BytePlus key, and an OpenRouter key no longer covers it", () => {
  // The runtime's `video_generate` reads BYTEPLUS_API_KEY and nothing else
  // (Seedance 2.5 on BytePlus since 0.275.0; through OpenRouter before).
  const reqs = collectKeyRequirements([
    { id: "video-gen", name: "Video Vera", model: null, toolNames: ["video_generate"] },
  ]);
  assert.deepEqual(reqs.map((r) => r.usage.key), ["BYTEPLUS_API_KEY"]);
  assert.deepEqual(
    unmetKeyRequirements(reqs, new Set(["OPENROUTER_API_KEY"])).map((r) => r.usage.key),
    ["BYTEPLUS_API_KEY"],
  );
  assert.deepEqual(unmetKeyRequirements(reqs, new Set(["BYTEPLUS_API_KEY"])), []);
  // The key alone is not enough, so the Keychain entry says what else is.
  assert.match(RUNTIME_KEY_USAGE_BY_KEY.get("BYTEPLUS_API_KEY")!.note!, /activate Dreamina Seedance 2\.5/);
});
