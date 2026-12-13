import assert from "node:assert/strict";
import { test } from "node:test";

import { SUPPORTED_LOCALES, type Locale } from "@/lib/i18n/locales";

import { PRODUCT_NAME, PUNCH_LINE_COPY, PUNCH_LINE_EN, punchLine } from "./branding";

// Guards locale parity for the punch line, the same way the other localized
// copy modules are guarded (AGENTS.md → "Localized default-agent seed
// prompts"): catches the "edited English, forgot ja/zh" mistake without
// asserting on translated prose.

const LOCALES = SUPPORTED_LOCALES as readonly Locale[];

test("English copy matches the exported canonical punch line", () => {
  assert.equal(punchLine("en"), PUNCH_LINE_EN);
});

test("every locale has a non-empty punch line of its own", () => {
  for (const locale of LOCALES) {
    const line = PUNCH_LINE_COPY[locale];
    assert.ok(line && line.trim().length > 0, `${locale}: punch line must not be empty`);
    if (locale !== "en") {
      assert.notEqual(line, PUNCH_LINE_EN, `${locale}: punch line is untranslated English`);
    }
  }
});

test("punchLine normalizes unknown locales instead of throwing", () => {
  assert.equal(punchLine("zh"), PUNCH_LINE_COPY["zh-CN"]);
  assert.ok(punchLine(undefined).trim().length > 0);
  assert.ok(punchLine("fr").trim().length > 0);
});

test("the product name is one unlocalized string", () => {
  assert.equal(PRODUCT_NAME, "Agent OS");
});
