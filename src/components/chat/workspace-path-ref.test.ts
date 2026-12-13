import assert from "node:assert/strict";
import { test } from "node:test";

import { looksLikeWorkspacePath } from "@/components/chat/workspace-path-ref";

const THREAD = "users/hana.sato_example.com/workspace/a6aef46f-b36f-44ba-9def-b551750739a3";

test("plain workspace paths still resolve", () => {
  assert.equal(looksLikeWorkspacePath(`${THREAD}/report.csv`), true);
  assert.equal(looksLikeWorkspacePath("outputs/summary.md"), true);
  assert.equal(looksLikeWorkspacePath("projects/p1/pages/q3-launch.md"), true);
});

test("file names with spaces resolve", () => {
  for (const name of [
    "September 2026 Lead Source Visualization.html",
    "September 2026 Lead Source Breakdown.csv",
    "September 2026 Lead Source Standard Report.txt",
    "Q3 - Final (v2).pdf",
  ]) {
    assert.equal(looksLikeWorkspacePath(`${THREAD}/${name}`), true, name);
  }
  assert.equal(looksLikeWorkspacePath("outputs/Q3 Reports/summary table.xlsx"), true);
});

test("spaced spans that read as commands or prose stay plain code", () => {
  for (const raw of [
    "outputs/a.csv > outputs/b.csv",
    "outputs/a.csv | head",
    "skills/foo/run.py --input data.csv",
    "outputs/report.csv -n 5",
    "outputs/some folder name",
    "outputs/ report.csv",
    "outputs/report\tfinal.csv",
    "outputs/$HOME notes.txt",
  ]) {
    assert.equal(looksLikeWorkspacePath(raw), false, raw);
  }
});

test("folders, traversal and foreign shapes are still rejected", () => {
  assert.equal(looksLikeWorkspacePath("users/hana.sato_example.com"), false);
  assert.equal(looksLikeWorkspacePath(THREAD), false);
  assert.equal(looksLikeWorkspacePath("outputs/"), false);
  assert.equal(looksLikeWorkspacePath("outputs/../secret.txt"), false);
  assert.equal(looksLikeWorkspacePath("/etc/passwd"), false);
  assert.equal(looksLikeWorkspacePath("process.env.X"), false);
  assert.equal(looksLikeWorkspacePath("docs/Lead Source Report.html"), false);
});
