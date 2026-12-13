import assert from "node:assert/strict";
import test from "node:test";

import {
  artifactAnchorKey,
  artifactFallbackLabel,
  artifactShellPath,
  isArtifactAnchorKind,
  validArtifactAnchorRef,
} from "./artifact-anchors";

test("artifact anchor kinds are recognized, others are not", () => {
  assert.ok(isArtifactAnchorKind("table"));
  assert.ok(isArtifactAnchorKind("page"));
  assert.ok(isArtifactAnchorKind("app"));
  assert.ok(!isArtifactAnchorKind("topic"));
  assert.ok(!isArtifactAnchorKind("project"));
  assert.ok(!isArtifactAnchorKind("task"));
  // Reserved in the DB CHECK, but deliberately not a live channel kind — rows
  // are referred to in their table's channel instead.
  assert.ok(!isArtifactAnchorKind("table_row"));
  assert.ok(!isArtifactAnchorKind(null));
});

test("table refs accept the runtime's slug ids", () => {
  assert.ok(validArtifactAnchorRef("table", "sales-pipeline"));
  // Collision suffix: `<slug>-<base36 timestamp>`.
  assert.ok(validArtifactAnchorRef("table", "sales-pipeline-m1abc2de"));
  // The runtime slug alphabet is UNICODE alphanumerics — a Japanese or
  // Chinese table title mints ids like these, and they must validate or
  // the product's primary locales get a dead discussion rail.
  assert.ok(validArtifactAnchorRef("table", "入金報告"));
  assert.ok(validArtifactAnchorRef("table", "2026-予算"));
  assert.ok(validArtifactAnchorRef("table", "财务报表"));
  assert.ok(!validArtifactAnchorRef("table", ""));
  assert.ok(!validArtifactAnchorRef("table", "Sales Pipeline"));
  assert.ok(!validArtifactAnchorRef("table", "-leading-hyphen"));
});

test("page refs are markdown bundle paths, app refs are not", () => {
  assert.ok(validArtifactAnchorRef("page", "pages/roadmap.md"));
  assert.ok(validArtifactAnchorRef("app", "assets/dashboard.html"));
  assert.ok(!validArtifactAnchorRef("page", "assets/dashboard.html"));
  assert.ok(!validArtifactAnchorRef("app", "pages/roadmap.md"));
  // Path hygiene: no traversal, no absolute paths, no empty segments.
  assert.ok(!validArtifactAnchorRef("page", "../outside.md"));
  assert.ok(!validArtifactAnchorRef("page", "/etc/passwd.md"));
  assert.ok(!validArtifactAnchorRef("app", "a//b.html"));
});

test("anchor keys and shell paths address the artifact", () => {
  assert.equal(artifactAnchorKey("table", "sales"), "table:sales");
  assert.equal(artifactShellPath("table", "sales"), "tables/~sales");
  assert.equal(artifactShellPath("page", "pages/roadmap.md"), "pages/pages/roadmap.md");
  assert.equal(artifactShellPath("app", "assets/x.html"), "dashboards/assets/x.html");
});

test("fallback labels read like the artifact", () => {
  assert.equal(artifactFallbackLabel("page", "pages/roadmap.md"), "roadmap");
  assert.equal(artifactFallbackLabel("app", "assets/dashboard.html"), "dashboard.html");
  assert.equal(artifactFallbackLabel("table", "sales"), "sales");
});
