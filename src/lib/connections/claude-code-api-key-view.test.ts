import assert from "node:assert/strict";
import { test } from "node:test";

import { parseClaudeCodeApiKey, withClaudeCodeApiKey } from "./claude-code-api-key-view";

const USABLE = { usable: true, keySet: true, approved: true, keyValid: true };
const HELD_BACK = { usable: false, keySet: true, approved: false, keyValid: true };

test("a usable key connects nothing: the lane keeps the plan's status, with the key beside it", () => {
  assert.deepEqual(withClaudeCodeApiKey({ status: "disconnected", tokenHint: null }, USABLE), {
    status: "disconnected",
    tokenHint: null,
    apiKey: USABLE,
  });
  assert.deepEqual(withClaudeCodeApiKey({ status: "active", tokenHint: "sk-ant-…wxyz" }, USABLE), {
    status: "active",
    tokenHint: "sk-ant-…wxyz",
    apiKey: USABLE,
  });
  assert.deepEqual(withClaudeCodeApiKey({ status: null }, HELD_BACK), { status: null, apiKey: HELD_BACK });
  assert.deepEqual(withClaudeCodeApiKey({ status: "disconnected" }, null), { status: "disconnected", apiKey: null });
});

test("reads only a real answer from the agent computer", () => {
  assert.deepEqual(parseClaudeCodeApiKey({ relay: true, keySet: true, approved: true, usable: true }), USABLE);
  assert.deepEqual(parseClaudeCodeApiKey({ usable: false, keySet: true }), {
    usable: false, keySet: true, approved: false, keyValid: true,
  });
  // 0.358.0 says when what the Keychain holds is not an Anthropic API key.
  assert.deepEqual(parseClaudeCodeApiKey({ relay: true, keySet: true, approved: true, keyValid: false, usable: false }), {
    usable: false, keySet: true, approved: true, keyValid: false,
  });
  assert.equal(parseClaudeCodeApiKey({ error: "agent is not a valid agent" }), null);
  assert.equal(parseClaudeCodeApiKey(null), null);
  assert.equal(parseClaudeCodeApiKey("usable"), null);
});
