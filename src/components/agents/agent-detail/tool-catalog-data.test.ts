import assert from "node:assert/strict";
import { test } from "node:test";
import type { CatalogTool, ToolBundleInfo } from "../types";
import { bundlePresentation, catalogToolCategory, matchesBundleSearch, matchesCatalogSearch } from "./tool-catalog-data";

const calendar: CatalogTool = { id: "calendar_read", label: "カレンダー", description: "Read events and meetings", category: "Communication" };
const bundle: ToolBundleInfo = { id: "google-workspace", label: "Google Workspace", description: "Google services", tools: [calendar.id, "future_tool"], skills: ["gws-calendar-create"], includes: [] };
const catalog = new Map([[calendar.id, calendar]]);

test("bundle search finds contained tools and skills, including localized tool names", () => {
  for (const query of ["  GOOGLE  ", "カレンダー", "meetings", "calendar_read", "gws-calendar-create", "future_tool"]) {
    assert.ok(matchesBundleSearch(bundle, query, catalog), query);
  }
  assert.equal(matchesBundleSearch(bundle, "salesforce", catalog), false);
});

test("empty search shows all items; missing optional descriptions are safe", () => {
  assert.ok(matchesCatalogSearch("  ", [undefined]));
  assert.ok(matchesCatalogSearch(" docs ", ["Team Docs", undefined]));
  assert.equal(matchesCatalogSearch("docs", [undefined, "Calendar"]), false);
});

test("unknown bundles and categories remain browsable, including older tool catalogs", () => {
  assert.equal(bundlePresentation("future-bundle").category, "other");
  assert.equal(catalogToolCategory({ ...calendar, category: "Future tools" }), "other");
  assert.equal(catalogToolCategory({ ...calendar, category: "Future tools", bundle: "github" }), "developer");
  assert.equal(catalogToolCategory(calendar), "work");
});
