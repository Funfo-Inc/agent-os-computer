import assert from "node:assert/strict";
import { test } from "node:test";

import { ANTHROPIC_API_KEY_RE as RUNTIME_RE } from "../../../apps/mastra-runtime/src/anthropic-key-format";
import { ANTHROPIC_API_KEY_RE, NOT_AN_ANTHROPIC_KEY, providerKeyValueError } from "./provider-key-format";

test("the web app and the agent computer agree on what an Anthropic API key looks like", () => {
  assert.equal(ANTHROPIC_API_KEY_RE.source, RUNTIME_RE.source);
  assert.equal(ANTHROPIC_API_KEY_RE.flags, RUNTIME_RE.flags);
});

test("refuses what cannot be an Anthropic API key, and only for that key", () => {
  for (const value of ["ファンフォ株式会社｜ab 天增转化方案", "sk-ant-api03-abc def", "sk-ant-api03-a\nsk-ant-api03-b", "my-key", "sk-proj-abc"]) {
    assert.equal(providerKeyValueError("ANTHROPIC_API_KEY", value), NOT_AN_ANTHROPIC_KEY, JSON.stringify(value));
  }
  assert.equal(providerKeyValueError("ANTHROPIC_API_KEY", " sk-ant-api03-Ab_9-z\n"), null);
  assert.equal(providerKeyValueError("ANTHROPIC_API_KEY", null), null);
  assert.equal(providerKeyValueError("OPENAI_API_KEY", "anything"), null);
});
