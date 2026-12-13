import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultSleepSchedule, isWithinWorkingHours, shouldKeepRuntimeAwake, sleepScheduleSchema, sleepSettingsSchema } from "./sleep-schedule";

const schedule = defaultSleepSchedule("Asia/Tokyo");
const at = (time: string) => isWithinWorkingHours(schedule, new Date(time));

test("workdays use local time, with an inclusive start and exclusive end", () => {
  assert.equal(at("2026-10-26T08:59:59+09:00"), false);
  assert.equal(at("2026-10-26T09:00:00+09:00"), true);
  assert.equal(at("2026-10-26T17:59:59+09:00"), true);
  assert.equal(at("2026-10-26T18:00:00+09:00"), false);
  assert.equal(at("2026-10-25T12:00:00+09:00"), false);
  assert.equal(at("2026-10-31T12:00:00+09:00"), false);
});

test("all-day mode uses local midnight and ignores clock inputs", () => {
  const allDay = { ...schedule, allDay: true, days: [1] };
  assert.equal(isWithinWorkingHours(allDay, new Date("2026-10-26T00:00:00+09:00")), true);
  assert.equal(isWithinWorkingHours(allDay, new Date("2026-10-26T23:59:59+09:00")), true);
  assert.equal(isWithinWorkingHours(allDay, new Date("2026-10-27T00:00:00+09:00")), false);
});

test("overnight windows extend from the selected day, including across a week", () => {
  const night = { ...schedule, days: [5, 7], startTime: "22:00", endTime: "06:00" };
  for (const [date, expected] of [
    ["2026-10-30T05:00:00+09:00", false],
    ["2026-10-30T22:00:00+09:00", true],
    ["2026-10-31T05:59:00+09:00", true],
    ["2026-10-31T06:00:00+09:00", false],
    ["2026-11-02T05:59:00+09:00", true],
    ["2026-11-02T06:00:00+09:00", false],
  ] as const) assert.equal(isWithinWorkingHours(night, new Date(date)), expected, date);
});

test("DST follows wall time, including repeated and skipped hours", () => {
  const dst = { ...schedule, timeZone: "America/New_York", days: [7], startTime: "01:00", endTime: "03:00" };
  assert.equal(isWithinWorkingHours(dst, new Date("2026-11-01T05:30:00Z")), true);
  assert.equal(isWithinWorkingHours(dst, new Date("2026-11-01T06:30:00Z")), true);
  assert.equal(isWithinWorkingHours(dst, new Date("2026-11-01T08:00:00Z")), false);
  assert.equal(isWithinWorkingHours(dst, new Date("2026-03-08T06:59:00Z")), true);
  assert.equal(isWithinWorkingHours(dst, new Date("2026-03-08T07:00:00Z")), false);
});

test("UTC and fractional-offset zones are independent of the server zone", () => {
  const kathmandu = { ...schedule, timeZone: "Asia/Kathmandu" };
  assert.equal(isWithinWorkingHours(kathmandu, new Date("2026-10-26T03:14:00Z")), false);
  assert.equal(isWithinWorkingHours(kathmandu, new Date("2026-10-26T03:15:00Z")), true);
  assert.equal(isWithinWorkingHours({ ...schedule, timeZone: "UTC" }, new Date("2026-10-26T09:00:00Z")), true);
});

test("reject malformed schedules and ambiguous modes", () => {
  for (const patch of [
    { timeZone: "invalid/zone" }, { days: [] }, { days: [0] }, { days: [8] },
    { days: [1, 1] }, { days: [1.5] }, { startTime: "9:00" }, { endTime: "24:00" },
    { startTime: "09:60" }, { endTime: "09:00" }, { allDay: "true" },
  ]) assert.equal(sleepScheduleSchema.safeParse({ ...schedule, ...patch }).success, false);
  assert.equal(sleepSettingsSchema.safeParse({ autoSleepEnabled: false, schedule }).success, false);
  assert.equal(sleepSettingsSchema.safeParse({ autoSleepEnabled: "true" }).success, false);
  assert.deepEqual(sleepSettingsSchema.parse({ autoSleepEnabled: true }), { autoSleepEnabled: true, schedule: null });
});

test("legacy behavior and always-on pins take precedence; corrupt schedules fail safe", () => {
  const outside = new Date("2026-10-25T00:00:00Z");
  assert.equal(shouldKeepRuntimeAwake(false, null, outside), true);
  assert.equal(shouldKeepRuntimeAwake(false, schedule, outside), true);
  assert.equal(shouldKeepRuntimeAwake(true, null, outside), false);
  assert.equal(shouldKeepRuntimeAwake(true, schedule, outside), false);
  assert.equal(shouldKeepRuntimeAwake(true, { days: [] }, outside), true);
});
