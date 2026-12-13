import assert from "node:assert/strict";
import test from "node:test";
import { pageDimensions } from "../../components/projects/page-format";
import { pageAuthoringContext } from "./page-authoring-context";

test("page discussion instructions use the live file and the renderer's dimensions in every locale", () => {
  const variants = ["en", "ja", "zh-CN"].map(locale => pageAuthoringContext(locale as "en" | "ja" | "zh-CN", "project-id", "pages/guide.md"));
  for (const text of variants) {
    assert(text.includes("`projects/project-id/pages/guide.md`"));
    for (const token of ["`page_layout`", "`format: a4`", "`format: a4-landscape`", "`format: continuous`", "`.pptx`", "`pptx`", "`html-design`"]) {
      assert(text.includes(token), `Missing authoring contract: ${token}`);
    }
    for (const format of ["a4", "a4-landscape"] as const) {
      const { width, height, margin } = pageDimensions(format);
      assert(text.includes(`${width} × ${height} mm`));
      assert(text.includes(`${margin} mm`));
    }
    assert(!/\{\w+\}/.test(text), "All dimensions and file references must be interpolated");
  }
  // Each new instruction paragraph must be localized, not silently fall back.
  const english = variants[0].split("\n\n");
  for (const text of variants.slice(1)) {
    const localized = text.split("\n\n");
    assert.equal(localized.length, english.length);
    localized.forEach((paragraph, index) => assert.notEqual(paragraph, english[index]));
  }
});

test("instructions send deck requests to a real deck instead of reshaping the page", () => {
  const text = pageAuthoringContext("en", "project-id", "pages/deck.md");
  assert(text.includes("on every request"));
  assert(text.includes("Preserve `page_layout`"));
  assert(text.includes("don't restructure this page into slides"));
  assert(!text.includes("`format: slides`"), "The retired slide format is no longer offered");
  assert(!text.includes("project-slides"), "The retired skill is no longer referenced");
});
