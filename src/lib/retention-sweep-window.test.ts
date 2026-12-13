import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  isSweepDue,
  SWEEP_COOLDOWN_MS,
  shouldStampSwept,
} from "./retention-sweep-window";

const NOW = new Date("2026-08-23T12:00:00.000Z");
const agoMs = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

describe("isSweepDue", () => {
  it("treats a never-swept agent computer as due", () => {
    // The eight tenants that had never been swept once. They must go first,
    // not be filtered out by a missing stamp.
    assert.equal(isSweepDue(null, NOW), true);
    assert.equal(isSweepDue(undefined, NOW), true);
  });

  it("suppresses an agent computer swept inside the cooldown", () => {
    assert.equal(isSweepDue(agoMs(SWEEP_COOLDOWN_MS - 60_000), NOW), false);
    assert.equal(isSweepDue(agoMs(60_000), NOW), false);
  });

  it("releases it once the cooldown has elapsed", () => {
    assert.equal(isSweepDue(agoMs(SWEEP_COOLDOWN_MS), NOW), true);
    assert.equal(isSweepDue(agoMs(SWEEP_COOLDOWN_MS + 60_000), NOW), true);
  });

  it("accepts a Date as readily as an ISO string", () => {
    assert.equal(isSweepDue(new Date(NOW.getTime() - SWEEP_COOLDOWN_MS), NOW), true);
    assert.equal(isSweepDue(new Date(NOW.getTime() - 1000), NOW), false);
  });

  it("treats an unparseable stamp as never-swept rather than never-due", () => {
    // Failing open matters here: failing closed would exclude a workspace from
    // retention permanently, and silently, on one bad timestamp.
    assert.equal(isSweepDue("not a timestamp", NOW), true);
  });

  it("stays under a day so the eligible moment can drift across the clock", () => {
    // At exactly 24h a workspace swept at 09:05 is ineligible at 09:00 the next
    // day and slides forward until it lands in its asleep window — the same
    // fixed-instant fragility this module exists to remove.
    assert.ok(
      SWEEP_COOLDOWN_MS < 24 * 60 * 60 * 1000,
      "cooldown must be under 24h or eligibility re-pins to the clock",
    );
  });
});

describe("shouldStampSwept", () => {
  it("stamps a pass that reached the runtime and drained it", () => {
    assert.equal(shouldStampSwept({ asleep: false, hitExportCap: false }), true);
  });

  it("does NOT stamp an asleep pass", () => {
    // The whole bug in one assertion: stamping here consumed the workspace's
    // turn without archiving anything, and a box that auto-sleeps was asleep
    // at the cron's fixed instant every single day.
    assert.equal(shouldStampSwept({ asleep: true, hitExportCap: false }), false);
  });

  it("does NOT stamp a pass that hit the per-run export cap", () => {
    // More to do, and the workspace is awake right now — come straight back
    // rather than waiting out a cooldown with a backlog still queued.
    assert.equal(shouldStampSwept({ asleep: false, hitExportCap: true }), false);
  });
});
