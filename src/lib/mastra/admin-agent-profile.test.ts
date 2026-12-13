import assert from "node:assert/strict";
import { test } from "node:test";

import { validateProfileHtml } from "@/lib/agents/profile-html";

import { ADMIN_AGENT_PROFILE_HTML, adminAgentProfileHtml } from "./admin-agent-profile";

const LOCALES = ["en", "ja", "zh-CN"] as const;

test("admin profile ships every locale, distinct and non-empty", () => {
  for (const locale of LOCALES) {
    const html = ADMIN_AGENT_PROFILE_HTML[locale];
    assert.ok(html && html.length > 0, `${locale} variant missing`);
  }
  assert.notEqual(ADMIN_AGENT_PROFILE_HTML.en, ADMIN_AGENT_PROFILE_HTML.ja);
  assert.notEqual(ADMIN_AGENT_PROFILE_HTML.ja, ADMIN_AGENT_PROFILE_HTML["zh-CN"]);
});

test("admin profile passes the write-path validation (64 KB cap)", () => {
  for (const locale of LOCALES) {
    const checked = validateProfileHtml(ADMIN_AGENT_PROFILE_HTML[locale]);
    assert.ok(checked.ok, `${locale} variant rejected by validateProfileHtml`);
  }
});

test("admin profile is self-contained — no external resources", () => {
  for (const locale of LOCALES) {
    const html = ADMIN_AGENT_PROFILE_HTML[locale];
    // The profile renders under a no-network CSP; any http(s) reference would
    // silently break. data: URIs and inline SVG are the only images allowed.
    assert.ok(!/https?:\/\//.test(html), `${locale} variant references an external URL`);
  }
});

test("admin profile structure is identical across locales (only prose differs)", () => {
  const shape = (html: string) => ({
    gauges: (html.match(/class="gauge"/g) ?? []).length,
    runs: (html.match(/class="run"/g) ?? []).length,
    console: (html.match(/class="console"/g) ?? []).length,
    asks: (html.match(/class="ask"/g) ?? []).length,
    svgs: (html.match(/<svg /g) ?? []).length,
    // The click-to-copy contract from the agent-profile skill: chips carry
    // the copy glyph and the document ships the copy script.
    copyScript: html.includes("ask-copy") && html.includes("<script>"),
  });
  const en = shape(ADMIN_AGENT_PROFILE_HTML.en);
  assert.ok(en.gauges === 3 && en.runs === 6 && en.console === 1 && en.asks >= 3 && en.copyScript);
  assert.deepEqual(shape(ADMIN_AGENT_PROFILE_HTML.ja), en);
  assert.deepEqual(shape(ADMIN_AGENT_PROFILE_HTML["zh-CN"]), en);
});

test("adminAgentProfileHtml falls back to the default locale", () => {
  assert.equal(adminAgentProfileHtml("en"), ADMIN_AGENT_PROFILE_HTML.en);
  // An unknown locale value degrades to the default (ja) rather than undefined.
  assert.equal(
    adminAgentProfileHtml("xx" as never),
    ADMIN_AGENT_PROFILE_HTML.ja,
  );
});
