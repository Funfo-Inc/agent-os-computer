import assert from "node:assert/strict";
import { test } from "node:test";

import { threadListDateFormatter } from "./chat-relative-time";

const now = new Date(2026, 0, 1, 0, 8);
const format = threadListDateFormatter("en-GB", now, (key) => key);

test("Today and Yesterday follow the local calendar across midnight and New Year", () => {
  const today = format(new Date(2026, 0, 1, 0, 5).toISOString());
  const yesterday = format(new Date(2025, 11, 31, 23, 59).toISOString());
  assert.equal(today?.section, "Today");
  assert.equal(today?.label, "00:05");
  assert.equal(yesterday?.section, "Yesterday");
  assert.equal(yesterday?.label, "23:59");
});

test("older chats show their day under a month and year, with the exact time available", () => {
  for (const year of [2024, 2025]) {
    const date = new Date(year, 11, 30, 9, 15);
    const result = format(date.toISOString());
    assert.equal(result?.section, `December ${year}`);
    assert.match(result!.label, /30 Dec/);
    assert.match(result!.fullLabel, /09:15/);
  }
});

test("section and row text use the selected locale", () => {
  const formatJa = threadListDateFormatter("ja", now, (key) => (key === "Today" ? "今日" : "昨日"));
  assert.equal(formatJa(now.toISOString())?.section, "今日");
  const older = formatJa(new Date(2025, 11, 30).toISOString());
  assert.equal(older?.section, "2025年12月");
  assert.match(older!.label, /12月30日/);
});

test("threads without a usable date have no calendar label", () => {
  assert.equal(format(null), null);
  assert.equal(format("not a date"), null);
});
