import assert from "node:assert/strict";
import test from "node:test";
import { pageDimensions, readPageFormat, readPagePinned, readPageVisibility, SYSTEM_PAGE_PROPERTIES, withPageFormat, withPagePinned, withPageVisibility } from "./page-format";

test("a pin is an explicit true, set and removed without touching anything else", () => {
  assert.equal(readPagePinned({}), false);
  assert.equal(readPagePinned({ pinned: "true" }), false);
  const source = { title: "Guide", page_layout: { format: "a4" } };
  const pinned = withPagePinned(source, true);
  assert.equal(readPagePinned(pinned), true);
  assert.deepEqual(withPagePinned(pinned, false), source);
  assert.equal(Object.hasOwn(source, "pinned"), false);
});

test("a pin is never listed among a page's properties", () => {
  assert.equal(SYSTEM_PAGE_PROPERTIES.has("pinned"), true);
  assert.equal(SYSTEM_PAGE_PROPERTIES.has("summary"), false);
});

test("metadata is visible by default and only explicit false hides it", () => {
  for (const page_layout of [undefined, null, [], "a4", { show_metadata: "false" }]) {
    assert.deepEqual(readPageVisibility({ page_layout }), { metadata: true });
  }
  assert.deepEqual(readPageVisibility({ page_layout: { show_metadata: false } }), { metadata: false });
});

test("metadata visibility preserves page format, content metadata and unknown settings", () => {
  const source = { title: "Guide", tags: ["Lark"], summary: "Keep this", page_layout: { format: "a4", future: true } };
  const hidden = withPageVisibility(source, { metadata: false });
  assert.deepEqual(withPageFormat(hidden, "a4-landscape"), {
    ...source, page_layout: { ...source.page_layout, format: "a4-landscape", show_metadata: false },
  });
  assert.deepEqual(readPageVisibility(withPageVisibility(hidden, { metadata: true })), { metadata: true });
  assert.equal(Object.hasOwn(source.page_layout, "show_metadata"), false);
});

test("older pages and unrecognized layouts remain continuous", () => {
  for (const page_layout of [undefined, null, "a4", [], { format: "letter" }]) {
    assert.equal(readPageFormat({ page_layout }), "continuous");
  }
});

test("format changes preserve content metadata and other layout settings", () => {
  const base = { title: "Report", tags: ["weekly"], page_layout: { format: "a4", future: true } };
  const changed = withPageFormat(base, "a4-landscape");
  assert.equal(readPageFormat(changed), "a4-landscape");
  assert.deepEqual(changed, { ...base, page_layout: { format: "a4-landscape", future: true } });
  assert.equal(readPageFormat(base), "a4");
  assert.equal(readPageFormat(withPageFormat(changed, "continuous")), "continuous");
});

test("retired slide pages read as continuous and keep their stored settings", () => {
  const presentation = { enabled: true, theme: "midnight", accent: "brand", slides: [{ layout: "title", align: "center" }] };
  const legacy = { title: "Deck", page_layout: { format: "slides", presentation } };
  assert.equal(readPageFormat(legacy), "continuous");
  const changed = withPageFormat(legacy, "a4");
  assert.deepEqual(changed, { title: "Deck", page_layout: { format: "a4", presentation } });
  assert.equal(readPageFormat(changed), "a4");
});

test("paper presets use physical dimensions with usable margins", () => {
  const portrait = pageDimensions("a4");
  const landscape = pageDimensions("a4-landscape");
  assert.deepEqual([portrait.width, portrait.height], [210, 297]);
  assert.deepEqual([landscape.width, landscape.height], [297, 210]);
  for (const preset of [portrait, landscape]) {
    assert.ok(preset.margin * 2 < Math.min(preset.width, preset.height));
  }
});
