import assert from "node:assert/strict";
import { bannedWords } from "../naming/hosting-names";
import { test } from "node:test";

import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";

import { PERSONAL_SETUP_KICKOFF, personalSetupKickoff } from "./personal-setup";

test("the setup kickoff exists in every locale and names the product", () => {
  for (const locale of SUPPORTED_LOCALES) {
    const text = PERSONAL_SETUP_KICKOFF[locale];
    assert.ok(text?.trim(), `missing ${locale}`);
    assert.match(text, /Agent OS/, `${locale} keeps the product name verbatim`);
    assert.doesNotMatch(text, bannedWords("mastra", "funfo", "workspace", "runtime"), locale);
    assert.equal(personalSetupKickoff(locale), text);
  }
});
