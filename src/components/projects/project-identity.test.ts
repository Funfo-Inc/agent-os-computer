import assert from "node:assert/strict";
import { test } from "node:test";

import { assetDisplayName } from "./project-identity";

test("an app is named without the extension that stores it", () => {
  assert.equal(assetDisplayName("assets/今日のToDo.html"), "今日のToDo");
  assert.equal(assetDisplayName("assets/sales-2026-07.html"), "Sales 2026 07");
  assert.equal(assetDisplayName("assets/weekly_report.HTM"), "Weekly report");
  // No directory, and a stem that is only separators — still a name, never "".
  assert.equal(assetDisplayName("dashboard.html"), "Dashboard");
  assert.equal(assetDisplayName("assets/-.html"), "-");
});

test("every other file keeps its filename, extension included", () => {
  // The extension is part of what a data file IS, and two files can share a
  // stem — `report.csv` and `report.png` must not both read as "Report".
  assert.equal(assetDisplayName("assets/rows.csv"), "rows.csv");
  assert.equal(assetDisplayName("assets/chart.png"), "chart.png");
  assert.equal(assetDisplayName("assets/今日のToDo.actions.json"), "今日のToDo.actions.json");
});
