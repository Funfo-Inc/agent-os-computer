import assert from "node:assert/strict";
import { test } from "node:test";

import { dictionaries } from "@/lib/i18n/dictionary";

import { HUB_SPECIALIST_TEMPLATES } from "./templates";

// The Talent pool's update list shows a specialist's changelog as "what's
// new", through `t()`. A line with no dictionary entry renders in English for
// everyone, and 12 of the 22 newest lines did. The newest line of each
// template is the one a one-version update shows, so that is the one that must
// be translated in the same change as the version bump. Older lines are not
// enforced: 54 of them predate this test.
test("the newest changelog line of every Talent pool specialist is translated", () => {
  const missing: string[] = [];
  for (const template of HUB_SPECIALIST_TEMPLATES) {
    const newest = template.changelog?.[0];
    if (!newest) continue;
    for (const locale of ["ja", "zh-CN"] as const) {
      if (!(newest.summary in dictionaries[locale])) {
        missing.push(`${template.slug}@${newest.version} (${locale})`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test("the newest changelog line is the template's own version", () => {
  // The update list reads "what's new" as the lines newer than the install, so
  // a version bump with no line of its own shows an update with nothing to say.
  const stale = HUB_SPECIALIST_TEMPLATES.filter(
    (template) => template.changelog?.[0] && template.changelog[0].version !== template.version,
  ).map((template) => `${template.slug}: ${template.version} vs ${template.changelog?.[0]?.version}`);
  assert.deepEqual(stale, []);
});
