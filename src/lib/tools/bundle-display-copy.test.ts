import assert from "node:assert/strict";
import { test } from "node:test";

import { TOOL_BUNDLES } from "../../../apps/mastra-runtime/src/bundles";
import { BUNDLE_DISPLAY_COPY, bundleDisplayCopy } from "./bundle-display-copy";

test("every bundle the agent computer defines reads in every locale", () => {
  for (const bundle of TOOL_BUNDLES) {
    const entry = BUNDLE_DISPLAY_COPY[bundle.id];
    assert.ok(entry, `no display copy for bundle ${bundle.id}`);
    assert.equal(entry.en.label, bundle.label, `${bundle.id}: English label drifted from the runtime`);
    for (const locale of ["en", "ja", "zh-CN"] as const) {
      assert.ok(entry[locale].label.trim(), `${bundle.id}: empty ${locale} label`);
      assert.ok(entry[locale].description.trim(), `${bundle.id}: empty ${locale} description`);
    }
  }
});

test("no copy for a bundle that no longer exists", () => {
  const ids = new Set(TOOL_BUNDLES.map((bundle) => bundle.id));
  for (const id of Object.keys(BUNDLE_DISPLAY_COPY)) assert.ok(ids.has(id), `stale copy: ${id}`);
});

test("an unknown bundle falls back to the agent computer's copy", () => {
  assert.deepEqual(bundleDisplayCopy("someday", "ja", { label: "Someday", description: "Later." }), {
    label: "Someday",
    description: "Later.",
  });
});
