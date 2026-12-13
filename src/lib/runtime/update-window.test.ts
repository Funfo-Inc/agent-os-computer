import assert from "node:assert/strict";
import { test } from "node:test";

import {
  defaultUpdateWindow,
  isMissingUpdateWindowColumn,
  isWithinUpdateWindow,
  mayRestartForUpdate,
  readUpdateWindow,
  updateWindowMinutes,
  updateWindowSchema,
} from "./update-window";

const tokyoNight = defaultUpdateWindow("Asia/Tokyo");

test("the default window is midnight to five in the chosen zone, every day", () => {
  assert.deepEqual(tokyoNight, { timeZone: "Asia/Tokyo", startTime: "00:00", endTime: "05:00" });
  // Sunday and Wednesday nights alike; start inclusive, end exclusive.
  for (const day of ["2026-12-06", "2026-12-09"]) {
    assert.equal(isWithinUpdateWindow(tokyoNight, new Date(`${day}T23:59:59+09:00`)), false);
    assert.equal(isWithinUpdateWindow(tokyoNight, new Date(`${day}T00:00:00+09:00`)), true);
    assert.equal(isWithinUpdateWindow(tokyoNight, new Date(`${day}T04:59:59+09:00`)), true);
    assert.equal(isWithinUpdateWindow(tokyoNight, new Date(`${day}T05:00:00+09:00`)), false);
  }
  // 15:30 UTC is 00:30 in Tokyo.
  assert.equal(isWithinUpdateWindow(tokyoNight, new Date("2026-12-07T15:30:00Z")), true);
  assert.equal(isWithinUpdateWindow(tokyoNight, new Date("2026-12-07T09:56:00Z")), false);
});

test("a window may run past midnight", () => {
  const late = { timeZone: "Asia/Tokyo", startTime: "22:00", endTime: "02:00" };
  assert.equal(updateWindowSchema.safeParse(late).success, true);
  assert.equal(updateWindowMinutes(late), 240);
  assert.equal(isWithinUpdateWindow(late, new Date("2026-12-07T21:59:00+09:00")), false);
  assert.equal(isWithinUpdateWindow(late, new Date("2026-12-07T23:00:00+09:00")), true);
  assert.equal(isWithinUpdateWindow(late, new Date("2026-12-08T01:59:00+09:00")), true);
  assert.equal(isWithinUpdateWindow(late, new Date("2026-12-08T02:00:00+09:00")), false);
});

test("a window must last at least an hour and name a real zone", () => {
  for (const bad of [
    { timeZone: "Asia/Tokyo", startTime: "00:00", endTime: "00:30" },
    { timeZone: "Asia/Tokyo", startTime: "03:00", endTime: "03:00" },
    { timeZone: "Asia/Tokyo", startTime: "23:30", endTime: "00:15" },
    { timeZone: "Mars/Olympus", startTime: "00:00", endTime: "05:00" },
    { timeZone: "Asia/Tokyo", startTime: "24:00", endTime: "05:00" },
    { timeZone: "Asia/Tokyo", startTime: "00:00", endTime: "05:00", days: [1] },
  ]) {
    assert.equal(updateWindowSchema.safeParse(bad).success, false, JSON.stringify(bad));
  }
  assert.equal(updateWindowSchema.safeParse({ timeZone: "UTC", startTime: "23:30", endTime: "00:30" }).success, true);
});

test("no window means any time; an unreadable one means no automatic restart", () => {
  const noon = new Date("2026-12-07T12:00:00+09:00");
  assert.equal(mayRestartForUpdate(null, noon), true);
  assert.equal(mayRestartForUpdate(undefined, noon), true);
  assert.equal(mayRestartForUpdate(tokyoNight, noon), false);
  assert.equal(mayRestartForUpdate(tokyoNight, new Date("2026-12-08T01:00:00+09:00")), true);
  assert.equal(mayRestartForUpdate({ startTime: "00:00" }, noon), false);
  assert.equal(mayRestartForUpdate("00:00-05:00", noon), false);
  assert.equal(readUpdateWindow({ startTime: "00:00" }), null);
  assert.deepEqual(readUpdateWindow(tokyoNight), tokyoNight);
});

test("only a missing auto_update_window column counts as not migrated yet", () => {
  assert.equal(isMissingUpdateWindowColumn({ code: "42703", message: "column workspace_runtimes.auto_update_window does not exist" }), true);
  assert.equal(isMissingUpdateWindowColumn({ message: "Could not find the 'auto_update_window' column of 'workspace_runtimes' in the schema cache" }), true);
  assert.equal(isMissingUpdateWindowColumn({ message: "DB unavailable" }), false);
  assert.equal(isMissingUpdateWindowColumn(null), false);
});
