import assert from "node:assert/strict";
import { test } from "node:test";

import {
  agentScopedRuntimeSecretKey,
  PER_AGENT_RUNTIME_SECRET_KEYS,
} from "@/lib/api/runtime-secret-keys";
import { collectKeyRequirements, unmetKeyRequirements } from "@/lib/models/provider-keys";

import { normalizeExaApiKey } from "./exa-key-parse";

// The per-agent Exa key spans two packages: this side WRITES
// `EXA_API_KEY__<SLUG>` into the runtime secret store, and the runtime's
// `exaAgentApiKeyName` / `agentScopedSecretKey` READ it. The literal below is
// that contract; apps/mastra-runtime/src/tools/exa-search.test.ts pins the same
// string from the other side, so changing one normalizer fails one of the two.
const SLUG = "exa-research-a1b2c3";
const SCOPED = "EXA_API_KEY__EXA_RESEARCH_A1B2C3";

test("the per-agent key name matches what the runtime reads", () => {
  assert.equal(agentScopedRuntimeSecretKey("EXA_API_KEY", SLUG), SCOPED);
  assert.equal(agentScopedRuntimeSecretKey("EXA_API_KEY", "my agent.v2"), "EXA_API_KEY__MY_AGENT_V2");
  // Only keys a tool actually reads per-agent may be listed — anything else
  // would let a per-agent value silence a warning for a tool that then fails.
  // EXA_API_KEY: pickExaApiKey (exa-search.ts); SFDX_AUTH_URL: pickSfAuthUrl
  // (sf-cli.ts); AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY: pickAwsCredentials
  // (aws-cli.ts); SUPABASE_ACCESS_TOKEN / VERCEL_TOKEN / CLOUDFLARE_API_TOKEN: pickCliToken
  // (cli-token-auth.ts).
  assert.deepEqual(
    [...PER_AGENT_RUNTIME_SECRET_KEYS],
    [
      "EXA_API_KEY",
      "SFDX_AUTH_URL",
      "AWS_ACCESS_KEY_ID",
      "AWS_SECRET_ACCESS_KEY",
      "SUPABASE_ACCESS_TOKEN",
      "VERCEL_TOKEN",
      "CLOUDFLARE_API_TOKEN",
    ],
  );
});

test("a pasted key survives the ways people actually paste it", () => {
  const key = "abcd1234-5678-90ef-ghij-klmnopqrstuv";
  assert.equal(normalizeExaApiKey(key), key);
  assert.equal(normalizeExaApiKey(`  ${key}\n`), key);
  assert.equal(normalizeExaApiKey(`EXA_API_KEY=${key}`), key);
  assert.equal(normalizeExaApiKey(`export EXA_API_KEY="${key}"`), key);
  assert.equal(normalizeExaApiKey(`'${key}'`), key);
});

test("anything that isn't a single key is rejected rather than stored", () => {
  assert.equal(normalizeExaApiKey(""), null);
  assert.equal(normalizeExaApiKey("   "), null);
  // Two tokens, a command line, a URL, or a too-short fragment: all mistakes
  // that would otherwise be stored and then fail as an auth error much later.
  assert.equal(normalizeExaApiKey("abcd1234-5678-90ef and then some"), null);
  assert.equal(normalizeExaApiKey("curl -H 'x-api-key: abcd1234567890abcd'"), null);
  assert.equal(normalizeExaApiKey("https://dashboard.exa.ai/api-keys"), null);
  assert.equal(normalizeExaApiKey("tooshort"), null);
});

test("an agent on its own Exa key is not reported as missing the agent computer key", () => {
  const agents = [
    {
      id: SLUG,
      name: "Deep Research Specialist",
      model: "openai/gpt-5.6-terra",
      toolNames: ["exa_web_search", "exa_get_contents", "exa_agent_run"],
    },
    {
      id: "zengin-9f9f9f",
      name: "Zengin Specialist",
      model: "openai/gpt-5.6-terra",
      toolNames: ["exa_web_search"],
    },
  ];
  const requirements = collectKeyRequirements(agents);
  const exa = requirements.find((req) => req.usage.key === "EXA_API_KEY");
  assert.ok(exa, "both agents depend on EXA_API_KEY through their tools");
  assert.equal(exa.agents.length, 2);

  // Nothing set anywhere: both agents are genuinely blocked.
  assert.deepEqual(
    unmetKeyRequirements(requirements, new Set<string>())
      .find((req) => req.usage.key === "EXA_API_KEY")
      ?.agents.map((a) => a.id),
    [SLUG, "zengin-9f9f9f"],
  );

  // The research agent has its own key: it drops out, the other stays.
  assert.deepEqual(
    unmetKeyRequirements(requirements, new Set([SCOPED]))
      .find((req) => req.usage.key === "EXA_API_KEY")
      ?.agents.map((a) => a.id),
    ["zengin-9f9f9f"],
  );

  // Workspace key set: the requirement disappears for everyone.
  assert.equal(
    unmetKeyRequirements(requirements, new Set(["EXA_API_KEY"])).some(
      (req) => req.usage.key === "EXA_API_KEY",
    ),
    false,
  );

  // A per-agent key belonging to a DIFFERENT agent must not cover this one, and
  // a per-agent form of a key nothing reads that way must not cover it either.
  assert.deepEqual(
    unmetKeyRequirements(requirements, new Set(["EXA_API_KEY__SOMEONE_ELSE"]))
      .find((req) => req.usage.key === "EXA_API_KEY")
      ?.agents.map((a) => a.id),
    [SLUG, "zengin-9f9f9f"],
  );
});
