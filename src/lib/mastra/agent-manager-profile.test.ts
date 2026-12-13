import assert from "node:assert/strict";
import { test } from "node:test";

import { validateProfileHtml } from "@/lib/agents/profile-html";

import { AGENT_MANAGER_PROFILE_HTML, agentManagerProfileHtml } from "./agent-manager-profile";

const LOCALES = ["en", "ja", "zh-CN"] as const;

test("agent manager profile ships every locale, distinct and non-empty", () => {
  for (const locale of LOCALES) {
    const html = AGENT_MANAGER_PROFILE_HTML[locale];
    assert.ok(html && html.length > 0, `${locale} variant missing`);
  }
  assert.notEqual(AGENT_MANAGER_PROFILE_HTML.en, AGENT_MANAGER_PROFILE_HTML.ja);
  assert.notEqual(AGENT_MANAGER_PROFILE_HTML.ja, AGENT_MANAGER_PROFILE_HTML["zh-CN"]);
});

test("agent manager profile passes the write-path validation (64 KB cap)", () => {
  for (const locale of LOCALES) {
    const checked = validateProfileHtml(AGENT_MANAGER_PROFILE_HTML[locale]);
    assert.ok(checked.ok, `${locale} variant rejected by validateProfileHtml`);
  }
});

test("agentManagerProfileHtml falls back to the default locale", () => {
  assert.equal(agentManagerProfileHtml("en"), AGENT_MANAGER_PROFILE_HTML.en);
  assert.equal(
    agentManagerProfileHtml("xx" as never),
    AGENT_MANAGER_PROFILE_HTML.ja,
  );
});
