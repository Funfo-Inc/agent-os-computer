import assert from "node:assert/strict";
import { test } from "node:test";

import { dictionaries } from "@/lib/i18n/dictionary";
import { MCP_CATALOG } from "@/lib/mcp/catalog";

/**
 * A catalog `note` is the provider-side prerequisite an operator must satisfy
 * BEFORE the sign-in can work (Money Forward's App Portal, freee's plan
 * gating). It used to be returned only by /api/mcp/catalog, which no UI reads,
 * so it was effectively dead text and its language didn't matter. It is now
 * rendered above the Sign in button on the agent's Connections tab — the last
 * screen before the operator is handed to the provider — so an untranslated
 * note ships a wall of the wrong language to whoever most needs to act on it.
 *
 * These guard the rule stated on `McpCatalogEntry.note`: English canonical in
 * the catalog, ja + zh-CN in the dictionary, same change.
 */

const NOTES = MCP_CATALOG.map((entry) => entry.note).filter(
  (note): note is string => typeof note === "string" && note.length > 0,
);

test("the catalog has notes to check (guard against a vacuous pass)", () => {
  assert.ok(NOTES.length > 0);
});

for (const locale of ["ja", "zh-CN"] as const) {
  test(`every catalog note is translated into ${locale}`, () => {
    const missing = NOTES.filter((note) => !(note in dictionaries[locale]));
    assert.deepEqual(missing, []);
  });

  test(`no ${locale} catalog note is left as the English string`, () => {
    const untranslated = NOTES.filter((note) => dictionaries[locale][note] === note);
    assert.deepEqual(untranslated, []);
  });
}

test("catalog notes keep provider product and permission names verbatim", () => {
  // The operator has to find these exact labels in the provider's own admin
  // console, so they must survive translation — a localized "App Portal" or a
  // translated plan name sends them looking for a menu item that isn't there.
  const verbatim: Record<string, readonly string[]> = {
    moneyforward: ["アプリポータル", "全権管理者", "アプリ連携", "クラウド会計・確定申告"],
    freee: ["freee人事労務", "freee会計"],
    // The permission checkboxes on Sentry's own consent screen, by their labels.
    sentry: ["sentry.io", "Inspect Issues & Events", "Seer", "Triage Issues", "Manage Projects & Teams"],
  };
  for (const [id, terms] of Object.entries(verbatim)) {
    const note = MCP_CATALOG.find((entry) => entry.id === id)?.note;
    assert.ok(note, `catalog entry ${id} should still carry a note`);
    for (const locale of ["ja", "zh-CN"] as const) {
      const translated = dictionaries[locale][note];
      assert.ok(translated, `${id} note missing from ${locale}`);
      for (const term of terms) {
        assert.ok(
          translated.includes(term),
          `${locale} note for ${id} dropped the verbatim term "${term}"`,
        );
      }
    }
  }
});
