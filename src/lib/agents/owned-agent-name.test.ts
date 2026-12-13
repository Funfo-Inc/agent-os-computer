import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from "@/lib/i18n/locales";

import { OWNED_AGENT_NAME, ownedAgentName } from "./owned-agent-name";

test("every locale spells the possessive", () => {
  // Same parity rule as the seed-copy modules: a locale added without an entry
  // here would silently fall back to English possessive-s in a CJK name.
  for (const locale of SUPPORTED_LOCALES) {
    assert.ok(OWNED_AGENT_NAME[locale as Locale], `no possessive for locale "${locale}"`);
    const out = ownedAgentName(locale as Locale, "Wei", "Screenshot Bob");
    assert.ok(out.includes("Wei"), `${locale}: owner dropped`);
    assert.ok(out.includes("Screenshot Bob"), `${locale}: name dropped`);
  }
});

test("the owner leads, in each language's own form", () => {
  assert.equal(ownedAgentName("en", "Wei", "Screenshot Bob"), "Wei's Screenshot Bob");
  assert.equal(ownedAgentName("ja", "Wei", "スクリーンショット Bob"), "Wei の スクリーンショット Bob");
  assert.equal(ownedAgentName("zh-CN", "Wei", "截图管理员"), "Wei 的 截图管理员");
});

test("no owner means the bare name, not a dangling possessive", () => {
  // A workspace-scoped specialist belongs to nobody, and a member can have no
  // resolvable display name at all — "'s Browser Specialist" would be worse
  // than no personalization.
  for (const owner of [null, undefined, "", "   "]) {
    assert.equal(ownedAgentName("en", owner, "Browser Specialist"), "Browser Specialist");
    assert.equal(ownedAgentName("ja", owner, "Browser スペシャリスト"), "Browser スペシャリスト");
  }
});

test("an owner name is trimmed, not pasted raw", () => {
  assert.equal(ownedAgentName("en", "  Wei  ", "Zengin Specialist"), "Wei's Zengin Specialist");
});

test("an unknown locale falls back to the default, not to nothing", () => {
  // Callers normalize, so this is belt-and-braces: the failure mode to avoid is
  // an undefined formatter throwing (or dropping the owner) mid-install.
  assert.equal(
    ownedAgentName("de" as Locale, "Wei", "Zengin Specialist"),
    ownedAgentName(DEFAULT_LOCALE, "Wei", "Zengin Specialist"),
  );
});
