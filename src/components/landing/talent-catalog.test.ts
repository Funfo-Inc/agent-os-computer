import assert from "node:assert/strict";
import { test } from "node:test";
import { SPECIALIST_TEMPLATES } from "@/lib/specialists/templates";
import { LANDING_SPECIALISTS } from "./talent-catalog";

test("the landing catalog matches the current specialist registry exactly once", () => {
  const slugs = LANDING_SPECIALISTS.map(({ slug }) => slug);
  assert.equal(new Set(slugs).size, slugs.length);
  assert.deepEqual(slugs, SPECIALIST_TEMPLATES.map(({ slug }) => slug));
});

test("public specialist profiles carry localized copy without prompts or private configuration", () => {
  for (const entry of LANDING_SPECIALISTS) {
    assert.deepEqual(Object.keys(entry).sort(), ["areas", "categories", "descriptions", "logo", "names", "slug"]);
    for (const locale of ["en", "ja", "zh-CN"] as const) {
      assert.ok(entry.names[locale].trim());
      assert.ok(entry.descriptions[locale].trim());
      assert.ok(entry.categories[locale].trim());
      assert.ok(entry.areas[locale].every((area) => area.trim()));
    }
  }
});
