import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import {
  DEFAULT_OBSERVABILITY_RETENTION_DAYS,
  MAX_OBSERVABILITY_RETENTION_DAYS,
  OBSERVABILITY_RETENTION_WARN_DAYS,
  effectiveObservabilityRetentionDays,
  earliestAvailableDay,
  fleetObservabilityRetentionDays,
} from "@/lib/observability/retention";

/**
 * Retention used to be one env var for the whole fleet; it is now per
 * workspace, with the env var as the fallback. The precedence and — more
 * importantly — the ceiling are what these pin: an unbounded hot store is the
 * failure mode the archive was built to end, so nothing may resolve above the
 * cap, whatever the env or a stale row says.
 */

const original = process.env.OBSERVABILITY_RETENTION_DAYS;

afterEach(() => {
  if (original === undefined) delete process.env.OBSERVABILITY_RETENTION_DAYS;
  else process.env.OBSERVABILITY_RETENTION_DAYS = original;
});

describe("fleetObservabilityRetentionDays", () => {
  it("defaults when the env var is unset", () => {
    delete process.env.OBSERVABILITY_RETENTION_DAYS;
    assert.equal(fleetObservabilityRetentionDays(), DEFAULT_OBSERVABILITY_RETENTION_DAYS);
  });

  it("reads a valid env value", () => {
    process.env.OBSERVABILITY_RETENTION_DAYS = "14";
    assert.equal(fleetObservabilityRetentionDays(), 14);
  });

  it("falls back on junk rather than retaining zero days", () => {
    for (const bad of ["", "abc", "0", "-5"]) {
      process.env.OBSERVABILITY_RETENTION_DAYS = bad;
      assert.equal(
        fleetObservabilityRetentionDays(),
        DEFAULT_OBSERVABILITY_RETENTION_DAYS,
        `expected the default for ${JSON.stringify(bad)}`,
      );
    }
  });

  it("clamps an env value above the ceiling", () => {
    process.env.OBSERVABILITY_RETENTION_DAYS = "3650";
    assert.equal(fleetObservabilityRetentionDays(), MAX_OBSERVABILITY_RETENTION_DAYS);
  });
});

describe("effectiveObservabilityRetentionDays", () => {
  it("prefers the agent computer's own window", () => {
    process.env.OBSERVABILITY_RETENTION_DAYS = "30";
    assert.equal(effectiveObservabilityRetentionDays(7), 7);
  });

  it("falls back to the fleet default when unset", () => {
    process.env.OBSERVABILITY_RETENTION_DAYS = "45";
    assert.equal(effectiveObservabilityRetentionDays(null), 45);
    assert.equal(effectiveObservabilityRetentionDays(undefined), 45);
  });

  it("clamps an agent computer row that is out of range", () => {
    // A row written before the constraint, or by hand, must not be able to
    // reintroduce the unbounded-store outage.
    assert.equal(effectiveObservabilityRetentionDays(9999), MAX_OBSERVABILITY_RETENTION_DAYS);
    assert.equal(effectiveObservabilityRetentionDays(0), 1);
    assert.equal(effectiveObservabilityRetentionDays(-3), 1);
  });

  it("warns below the ceiling, so the warning is reachable", () => {
    assert.ok(OBSERVABILITY_RETENTION_WARN_DAYS < MAX_OBSERVABILITY_RETENTION_DAYS);
  });
});

/**
 * The coverage floor the export dialog quotes. It is guidance, not a clamp —
 * see the note on the function — so the cases that matter are the ones where
 * a wrong answer would mislead someone about how far back they can ask.
 */
describe("earliestAvailableDay", () => {
  const NOW = new Date("2026-08-15T09:30:00Z");

  it("falls back to the start of the hot window when nothing is archived", () => {
    assert.equal(earliestAvailableDay(null, 30, NOW), "2026-07-16");
  });

  it("uses the oldest archived day once the archive holds history", () => {
    assert.equal(earliestAvailableDay("2026-05-02", 30, NOW), "2026-05-02");
  });

  it("keeps the hot window when it reaches further back than the archive", () => {
    // A workspace whose sweep only just started: the archive's oldest day is
    // newer than the retention window's start, and the hot store covers the gap.
    assert.equal(earliestAvailableDay("2026-08-01", 30, NOW), "2026-07-16");
  });

  it("tracks the agent computer's own retention window, not the fleet default", () => {
    assert.equal(earliestAvailableDay(null, 7, NOW), "2026-08-08");
    assert.equal(earliestAvailableDay(null, 90, NOW), "2026-05-17");
  });

  it("counts back in whole UTC days regardless of the time of day", () => {
    assert.equal(earliestAvailableDay(null, 30, new Date("2026-08-15T23:59:59Z")), "2026-07-16");
    assert.equal(earliestAvailableDay(null, 30, new Date("2026-08-15T00:00:01Z")), "2026-07-16");
  });
});
