import assert from "node:assert/strict";
import { test } from "node:test";

import { AGENT_SLUG_RE, STAMP_WINDOW_MS, stampVerdict } from "./ownership-stamp";

const NOW = Date.parse("2026-11-14T12:00:00Z");
const fresh = new Date(NOW - 5_000).toISOString();
const old = new Date(NOW - STAMP_WINDOW_MS - 1_000).toISOString();

test("a new row with no owner is stamped; a deleted one is revived", () => {
  assert.equal(stampVerdict({ owner_user_id: null, status: "active", created_at: fresh }, "u1", NOW), "unowned");
  assert.equal(stampVerdict({ owner_user_id: "u2", status: "deleted", created_at: old }, "u1", NOW), "revive");
  assert.equal(stampVerdict({ owner_user_id: null, status: "deleted", created_at: old }, "u1", NOW), "revive");
});

test("a live agent that belongs to someone else is refused", () => {
  assert.equal(stampVerdict({ owner_user_id: "u2", status: "active", created_at: fresh }, "u1", NOW), "refuse");
  assert.equal(stampVerdict({ owner_user_id: "u2", status: null, created_at: old }, "u1", NOW), "refuse");
});

test("an agent that has had no owner for a while cannot be claimed", () => {
  assert.equal(stampVerdict({ owner_user_id: null, status: "active", created_at: old }, "u1", NOW), "refuse");
  assert.equal(stampVerdict({ owner_user_id: null, status: "active", created_at: null }, "u1", NOW), "refuse");
});

test("a repeated call for the owner changes nothing", () => {
  assert.equal(stampVerdict({ owner_user_id: "u1", status: "active", created_at: old }, "u1", NOW), "keep");
});

test("slugs have a shape and a length", () => {
  for (const slug of ["sana", "line-c639fcc9", "Report_Bot.v2"]) assert.ok(AGENT_SLUG_RE.test(slug), slug);
  for (const slug of ["", "-lead", "a b", "a/b", "x".repeat(200), "名前"]) assert.ok(!AGENT_SLUG_RE.test(slug), slug);
});
