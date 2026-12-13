import assert from "node:assert/strict";
import { bannedWords } from "../naming/hosting-names";
import { test } from "node:test";

import { dictionaryFor } from "../i18n/dictionary";
import {
  PROVIDER_BUSY_CHANGE_ERROR,
  PROVIDER_BUSY_READ_ERROR,
  RESTART_START_FAILED_ERROR,
} from "./provider-busy";

// The routes send these English strings and the Status page renders them
// through `t()`, so a reworded constant without a matching dictionary entry
// silently falls back to English for every ja / zh-CN reader.
for (const message of [PROVIDER_BUSY_CHANGE_ERROR, PROVIDER_BUSY_READ_ERROR, RESTART_START_FAILED_ERROR]) {
  test(`"${message.slice(0, 40)}…" is translated in every locale`, () => {
    for (const locale of ["ja", "zh-CN"] as const) {
      const translated = dictionaryFor(locale)[message];
      assert.ok(translated, `${locale} is missing a translation`);
      assert.notEqual(translated, message);
    }
  });
}

test("none of the messages names the provider", () => {
  for (const message of [PROVIDER_BUSY_CHANGE_ERROR, PROVIDER_BUSY_READ_ERROR, RESTART_START_FAILED_ERROR]) {
    assert.doesNotMatch(message, bannedWords("rate limit", "runtime"));
  }
});
