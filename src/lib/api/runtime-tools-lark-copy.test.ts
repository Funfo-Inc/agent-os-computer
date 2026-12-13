import assert from "node:assert/strict";
import { test } from "node:test";

import {
  AGENT_PROFILE_HTML_MAX_BYTES,
  profileHtmlByteLength,
} from "@/lib/agents/profile-html";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/i18n/locales";

import {
  larkAgentCopy,
  LARK_AGENT_COPY,
  LARK_AGENT_INSTRUCTIONS_EN,
} from "./runtime-tools-lark-copy";

// Guards locale parity for the auto-managed Lark agent's seed copy, the same
// way default-agents.test.ts guards the workspace seed (see AGENTS.md →
// "Localized default-agent seed prompts"). Catches the "edited English, forgot
// ja/zh" mistake without asserting on translated prose.

const LOCALES = SUPPORTED_LOCALES as readonly Locale[];

// Section headers are translated, so compare the COUNT, not the words: a
// dropped/added paragraph block is the regression we care about.
function blockCount(text: string): number {
  return text.split(/\n\n+/).length;
}

// Backtick-wrapped identifiers (tool names, CLI commands/flags, scope/domain
// names, model ids, URLs) must be verbatim in every locale. Comparing the
// multiset catches one that was translated, dropped, or renamed.
function codeTokens(text: string): string[] {
  return [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]!).sort();
}

test("English copy matches the exported canonical instructions", () => {
  assert.equal(larkAgentCopy("en").instructions, LARK_AGENT_INSTRUCTIONS_EN);
});

test("every locale has non-empty name, description, and instructions", () => {
  for (const locale of LOCALES) {
    const copy = LARK_AGENT_COPY[locale];
    assert.ok(copy, `${locale}: copy entry must exist`);
    assert.ok(copy.name.trim().length > 0, `${locale}: name must not be empty`);
    assert.ok(copy.description.trim().length > 0, `${locale}: description must not be empty`);
    assert.ok(copy.instructions.trim().length > 0, `${locale}: instructions must not be empty`);
  }
});

test("ja/zh instructions are actually translated (differ from en)", () => {
  const en = LARK_AGENT_COPY.en.instructions;
  for (const locale of LOCALES) {
    if (locale === "en") continue;
    assert.notEqual(
      LARK_AGENT_COPY[locale].instructions,
      en,
      `${locale}: instructions look untranslated (identical to en)`,
    );
  }
});

test("instructions have the same block count in every locale", () => {
  const expected = blockCount(LARK_AGENT_COPY.en.instructions);
  for (const locale of LOCALES) {
    assert.equal(
      blockCount(LARK_AGENT_COPY[locale].instructions),
      expected,
      `${locale}: instructions have a different paragraph-block count than en — a block was added or dropped in one locale`,
    );
  }
});

test("instructions use identical code identifiers in every locale", () => {
  const expected = codeTokens(LARK_AGENT_COPY.en.instructions);
  for (const locale of LOCALES) {
    assert.deepEqual(
      codeTokens(LARK_AGENT_COPY[locale].instructions),
      expected,
      `${locale}: backtick-wrapped identifiers differ from en — keep tool names, CLI flags, scope/domain names, model ids, and URLs verbatim across all locales`,
    );
  }
});

test("the product name stays 'Lark' in every locale's display name", () => {
  for (const locale of LOCALES) {
    assert.match(
      LARK_AGENT_COPY[locale].name,
      /Lark/,
      `${locale}: agent name must keep the product name "Lark"`,
    );
  }
});

test("larkAgentCopy falls back to the default locale for unknown input", () => {
  const fallback = larkAgentCopy("xx" as Locale);
  assert.equal(fallback.instructions, LARK_AGENT_COPY.ja.instructions);
});

// Same parity rule as the rest of the copy (see specialist-copy.test.ts):
// either every locale ships a profileHtml or none do, and a shipped profile
// must be non-empty and within the 64 KB write cap.
test("profileHtml is locale-consistent and within the 64 KB cap when present", () => {
  const withProfile = LOCALES.filter(
    (locale) => typeof LARK_AGENT_COPY[locale].profileHtml === "string",
  );
  assert.ok(
    withProfile.length === 0 || withProfile.length === LOCALES.length,
    `profileHtml must be shipped for every locale or none (present in: ${withProfile.join(", ") || "none"})`,
  );
  for (const locale of withProfile) {
    const profile = LARK_AGENT_COPY[locale].profileHtml!;
    assert.ok(profile.trim().length > 0, `${locale}: profileHtml must not be empty`);
    assert.ok(
      profileHtmlByteLength(profile) <= AGENT_PROFILE_HTML_MAX_BYTES,
      `${locale}: profileHtml exceeds the ${AGENT_PROFILE_HTML_MAX_BYTES}-byte cap`,
    );
  }
});
