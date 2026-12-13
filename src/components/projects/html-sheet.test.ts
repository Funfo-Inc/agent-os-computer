import assert from "node:assert/strict";
import { test } from "node:test";
import { validProjectChatAnchor } from "@/lib/projects/project-chats";
import { pageAuthoringContext } from "@/lib/projects/page-authoring-context";
import { pagePinKey, sheetGeometry } from "./html-sheet";
import { projectHomeContent } from "./project-home";
import { projectSearchHitUrl } from "./project-paths";

test("a sheet keeps its A4 ratio at every zoom and fits a phone or a large pane", () => {
  for (const orientation of ["portrait", "landscape"] as const) {
    const sheet = { orientation, id: "sales", title: "Sales" };
    for (const pane of [{ width: 320, height: 400 }, { width: 1440, height: 820 }]) {
      const { width, height, scale } = sheetGeometry(sheet, pane, "fit");
      assert.ok(Math.abs(width / height - (orientation === "portrait" ? 210 / 297 : 297 / 210)) < 1e-8);
      assert.ok(width * scale <= pane.width + 0.001 && height * scale <= pane.height + 0.001);
      assert.ok(Math.abs(sheetGeometry(sheet, pane, "width").scale * width - pane.width) < 0.001);
      assert.deepEqual(sheetGeometry(sheet, pane, 2), { width, height, scale: 2 });
    }
  }
});

test("the unified list and search keep separate Page and old asset deep links", () => {
  const path = "pages/coffee.html";
  const updated_at = "2026-12-12";
  const home = projectHomeContent([{ path, name: "coffee.html", kind: "file", format: "a4-landscape" }], [],
    [{ path, size: 61, updated_at }, { path: "assets/sales.html", size: 42, updated_at }, { path: "photo.png", size: 8, updated_at }]);
  assert.equal(home.recent.length, 2);
  assert.deepEqual(home.widgets.map(file => file.path), ["assets/sales.html"]);
  assert.equal(home.pages[0]?.format, "a4-landscape");
  assert.equal(home.pages[0]?.title, "coffee");
  assert.equal(projectSearchHitUrl(null, "p", path, "open"), "/projects/p/pages/pages/coffee.html?find=open");
  assert.equal(projectSearchHitUrl(null, "p", "assets/sales.html"), "/projects/p/dashboards/assets/sales.html");
  assert.ok(validProjectChatAnchor("page", path));
  for (const invalid of ["assets/coffee.html", "pages/.private/a.html", "pages/../coffee.html", "pages/a.js"]) {
    assert.equal(validProjectChatAnchor("page", invalid), false);
  }
  assert.notEqual(pagePinKey("u", "p", path), pagePinKey("other", "p", path));
  assert.notEqual(pagePinKey("u", "p", path), pagePinKey("u", "q", path));
});

test("all locales direct Page discussions to the current HTML source and IDs", () => {
  const prompts = (["en", "ja", "zh-CN"] as const).map(lang => pageAuthoringContext(lang, "p123", "pages/coffee.html"));
  assert.equal(new Set(prompts).size, 3);
  for (const prompt of prompts) {
    for (const word of ["p123", "pages/coffee.html", "source=true", "data-sheet", "project_read", "A4"]) assert.ok(prompt.includes(word));
    assert.doesNotMatch(prompt, /YAML|page_layout/);
  }
});
