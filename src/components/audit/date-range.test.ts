import assert from "node:assert/strict";
import test from "node:test";

import {
  addLocalDays,
  localRangeInstants,
  paginationItems,
  rangeDays,
  rangePresets,
} from "./date-range";

test("local days convert to the local-midnight instants they cover", () => {
  const instants = localRangeInstants("2026-10-01", "2026-10-18");
  assert.ok(instants);
  const start = new Date(instants.startAt);
  const end = new Date(instants.endAt);
  assert.deepEqual([start.getFullYear(), start.getMonth(), start.getDate(), start.getHours()], [2026, 9, 1, 0]);
  assert.deepEqual(
    [end.getMonth(), end.getDate(), end.getHours(), end.getMinutes(), end.getMilliseconds()],
    [9, 18, 23, 59, 999],
  );
  assert.equal(localRangeInstants("nope", "2026-10-18"), null);
  assert.equal(rangeDays("2026-10-01", "2026-10-18"), 18);
  assert.equal(addLocalDays("2026-03-01", -1), "2026-02-28");
});

test("presets are relative to today and clamped to existing history", () => {
  const presets = rangePresets("2026-10-19", null);
  const byId = Object.fromEntries(presets.map((p) => [p.id, [p.from, p.to]]));
  assert.deepEqual(byId, {
    today: ["2026-10-19", "2026-10-19"],
    yesterday: ["2026-10-18", "2026-10-18"],
    "7d": ["2026-10-13", "2026-10-19"],
    "30d": ["2026-09-20", "2026-10-19"],
    thisMonth: ["2026-10-01", "2026-10-19"],
    lastMonth: ["2026-09-01", "2026-09-30"],
  });
  // History starting 10/05: last month is gone, 30 days starts at 10/05.
  const clamped = rangePresets("2026-10-19", "2026-10-05");
  assert.equal(clamped.some((p) => p.id === "lastMonth"), false);
  assert.deepEqual(clamped.find((p) => p.id === "30d")?.from, "2026-10-05");
});

test("pagination shows the ends, the neighbourhood, and gaps", () => {
  assert.deepEqual(paginationItems(0, 1), [0]);
  assert.deepEqual(paginationItems(0, 5), [0, 1, "gap", 4]);
  assert.deepEqual(paginationItems(0, 24), [0, 1, "gap", 23]);
  assert.deepEqual(paginationItems(11, 24), [0, "gap", 10, 11, 12, "gap", 23]);
  assert.deepEqual(paginationItems(23, 24), [0, "gap", 22, 23]);
  // A gap that would hide exactly one page shows the page instead.
  assert.deepEqual(paginationItems(3, 24), [0, 1, 2, 3, 4, "gap", 23]);
  assert.deepEqual(paginationItems(2, 5), [0, 1, 2, 3, 4]);
  assert.deepEqual(paginationItems(0, 0), []);
});
