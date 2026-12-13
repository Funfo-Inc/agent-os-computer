import assert from "node:assert/strict";
import { test } from "node:test";
import { arrangeByTimeOfDay } from "./time-of-day";

const HOUR = 3_600_000;
// Tokyo (UTC+9), computed without the machine's time zone.
const tokyoMinute = (timestamp: string) =>
  Math.floor(((Date.parse(timestamp) + 9 * HOUR) % (24 * HOUR)) / 60_000);

// The 24h window 2026-10-28 15:47 → 2026-10-29 15:47 Tokyo, hourly buckets.
const end = "2026-10-29T06:47:00.000Z";
const first = Date.parse("2026-10-28T06:00:00.000Z");
const points = Array.from({ length: 25 }, (_, i) => ({
  timestamp: new Date(first + i * HOUR).toISOString(),
  values: [i, 1] as (number | null)[],
}));

test("a 24h window becomes one local day, midnight first", () => {
  const { slots, nowAt } = arrangeByTimeOfDay(points, end, HOUR, tokyoMinute);
  assert.equal(slots.length, 24);
  assert.deepEqual(
    slots.map((slot) => slot.minute / 60),
    Array.from({ length: 24 }, (_, hour) => hour),
  );
  // 00:00 Tokyo is today's bucket 9 (15:00 + 9h).
  assert.deepEqual(slots[0].values, [9, 1]);
  assert.equal(nowAt, 15 + 47 / 60);
});

test("the window's partial first and last hours share one slot", () => {
  const { slots } = arrangeByTimeOfDay(points, end, HOUR, tokyoMinute);
  const fifteen = slots[15];
  assert.deepEqual(fifteen.timestamps, [points[0].timestamp, points[24].timestamp]);
  assert.deepEqual(fifteen.values, [0 + 24, 2]);
});

test("an unknown bucket makes its merged slot unknown, not smaller", () => {
  const gappy = points.map((point, i) =>
    i === 24 ? { ...point, values: [null, 1] } : point,
  );
  const { slots } = arrangeByTimeOfDay(gappy, end, HOUR, tokyoMinute);
  assert.deepEqual(slots[15].values, [null, 2]);
});

test("running counts keep the newer bucket instead of adding two counts", () => {
  const { slots } = arrangeByTimeOfDay(points, end, HOUR, tokyoMinute, "latest");
  assert.equal(slots.length, 24);
  assert.deepEqual(slots[15].timestamps, [points[24].timestamp]);
  assert.deepEqual(slots[15].values, [24, 1]);
});

test("no buckets means no slots and no now marker", () => {
  assert.deepEqual(arrangeByTimeOfDay([], end, HOUR, tokyoMinute), {
    slots: [],
    nowAt: null,
  });
});
