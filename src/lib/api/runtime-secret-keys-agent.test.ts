import assert from "node:assert/strict";
import { test } from "node:test";

import { agentScopedRuntimeSecretKey, agentSegmentOfSecretKey, secretKeySegmentOfAgent } from "./runtime-secret-keys";

test("a per-agent key name carries the agent's segment; a shared one carries none", () => {
  assert.equal(agentSegmentOfSecretKey("VERCEL_TOKEN"), null);
  assert.equal(agentSegmentOfSecretKey("OPENAI_API_KEY"), null);
  assert.equal(agentSegmentOfSecretKey("VERCEL_TOKEN__CODY_72A7549B"), "CODY_72A7549B");
  assert.equal(agentSegmentOfSecretKey("EXA_API_KEY__SANA"), "SANA");
  assert.equal(agentSegmentOfSecretKey("__LEADING"), null);
  assert.equal(agentSegmentOfSecretKey("TRAILING__"), null);
});

test("the segment read back from a key is the one written for that agent", () => {
  for (const slug of ["sana", "cody-72a7549b", "line-c639fcc9"]) {
    const key = agentScopedRuntimeSecretKey("SUPABASE_ACCESS_TOKEN", slug);
    assert.equal(agentSegmentOfSecretKey(key), secretKeySegmentOfAgent(slug), slug);
  }
});
