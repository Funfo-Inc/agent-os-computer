import assert from "node:assert/strict";
import test from "node:test";

import { ROLLUP_GRACE_DAYS, planDays, withinRollupGrace } from "./sweep-plan";

test("the plan is regrouped day-first, oldest first, without empty entries", () => {
  assert.deepEqual(
    planDays({
      spans: [{ day: "2026-10-02", rows: 5 }, { day: "2026-10-01", rows: 3 }],
      metrics: [{ day: "2026-10-01", rows: 2 }, { day: "2026-10-03", rows: 0 }],
      logs: [{ day: "2026-10-03", rows: 1 }],
    }),
    [
      { day: "2026-10-01", domains: ["spans", "metrics"] },
      { day: "2026-10-02", domains: ["spans"] },
      { day: "2026-10-03", domains: ["logs"] },
    ],
  );
  assert.deepEqual(planDays(undefined), []);
});

test("a day waits for its rollup only within the grace window", () => {
  assert.equal(ROLLUP_GRACE_DAYS, 3);
  // cutoff 2026-10-12: days from 2026-10-09 may wait, older ones go anyway.
  assert.equal(withinRollupGrace("2026-10-11", "2026-10-12"), true);
  assert.equal(withinRollupGrace("2026-10-09", "2026-10-12"), true);
  assert.equal(withinRollupGrace("2026-10-08", "2026-10-12"), false);
});
