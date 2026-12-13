import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CEILING_WINDOW_MS,
  FILE_LINKS_PER_DAY,
  NOTIFICATION_EMAILS_PER_DAY,
  PUBLIC_FILE_LINKS_BY_AGENTS_PER_DAY,
  ceilingWindowStart,
  overCeiling,
} from "./platform-ceilings";

test("the ceilings sit well above the busiest day seen", () => {
  // Busiest days when they were set: 94 notification emails, 10 links, 0 public links.
  assert.ok(NOTIFICATION_EMAILS_PER_DAY >= 94 * 10);
  assert.ok(FILE_LINKS_PER_DAY >= 10 * 10);
  assert.ok(PUBLIC_FILE_LINKS_BY_AGENTS_PER_DAY >= 10);
});

test("the window is the last 24 hours", () => {
  const now = Date.parse("2026-11-14T12:00:00Z");
  assert.equal(CEILING_WINDOW_MS, 24 * 60 * 60 * 1000);
  assert.equal(ceilingWindowStart(now), "2026-11-13T12:00:00.000Z");
});

test("a ceiling is reached at the number, not after it", () => {
  assert.equal(overCeiling(0, 20), false);
  assert.equal(overCeiling(19, 20), false);
  assert.equal(overCeiling(20, 20), true);
  assert.equal(overCeiling(500, 20), true);
});
