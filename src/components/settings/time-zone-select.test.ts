import assert from "node:assert/strict";
import { test } from "node:test";

import { timeZoneLabel, timeZoneOptions } from "./time-zone-select";

test("the zone list keeps UTC, the browser's zone and the saved zone, once each, sorted", () => {
  assert.deepEqual(
    timeZoneOptions("Etc/GMT-9", "Asia/Tokyo", ["Europe/London", "Asia/Tokyo", "America/New_York"]),
    ["America/New_York", "Asia/Tokyo", "Etc/GMT-9", "Europe/London", "UTC"],
  );
});

test("an underscore in a zone reads as a space", () => {
  assert.equal(timeZoneLabel("America/New_York"), "America/New York");
});
