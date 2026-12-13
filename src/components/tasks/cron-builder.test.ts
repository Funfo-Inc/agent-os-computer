import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { humanizeCron } from "./cron-builder";

// Echo the key with its values filled in, so the assertions read the shape.
const t = (key: string, values?: Record<string, string | number | null | undefined>) =>
  key.replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? ""));

/** Run `fn` with the process clock in `tz` (Node re-reads TZ when it is set). */
function inTimeZone(tz: string, fn: () => void) {
  const previous = process.env.TZ;
  process.env.TZ = tz;
  try {
    fn();
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
}

/** Strip the zone name, which depends on the ICU locale ("JST" vs "GMT+9"). */
const withoutZone = (label: string) => label.replace(/ (?:GMT[+-]\d+|[A-Z]{2,5})(?=\)|$)/g, "");

describe("humanizeCron", () => {
  it("renders hourly windows in the viewer's timezone, including the last run", () => {
    inTimeZone("Asia/Tokyo", () => {
      assert.match(
        humanizeCron("0 1-9 * * *", t, { localTime: true }),
        /^Hourly, 10:00 .+–18:00 .+ daily$/,
      );
      assert.match(
        humanizeCron("15 14-18 * * *", t, { localTime: true }),
        /^Hourly, 23:15 .+–03:15 .+ daily$/,
      );
    });
    inTimeZone("UTC", () => {
      assert.equal(humanizeCron("0 7-9 * * *", t), "Hourly, 07:00–09:00 daily");
    });
  });

  it("includes the final minute interval of a daily window in the viewer's timezone", () => {
    inTimeZone("Asia/Tokyo", () => {
      const label = humanizeCron("*/30 0-8 * * *", t, { localTime: true });
      assert.match(label, /^Every 30 min, 09:00 .+–17:30 .+ daily$/);
    });
    inTimeZone("UTC", () => {
      assert.equal(
        humanizeCron("*/15 9-17 * * *", t),
        "Every 15 min, 09:00–17:45 daily",
      );
    });
  });

  it("handles daily windows that cross local midnight", () => {
    inTimeZone("Asia/Tokyo", () => {
      assert.match(
        humanizeCron("*/30 14-18 * * *", t, { localTime: true }),
        /^Every 30 min, 23:00 .+–03:30 .+ daily$/,
      );
    });
  });

  it("keeps unsupported or invalid windows verbatim", () => {
    for (const cron of ["*/0 0-8 * * *", "*/7 0-8 * * *", "*/30 8-0 * * *", "*/30 0-24 * * *", "*/30 0-8 * * 1-5", "60 0-8 * * *", "0 8-0 * * *", "0 0-24 * * *", "0 0-8 * * 1-5"]) {
      assert.equal(humanizeCron(cron, t), cron);
    }
  });

  it("leads with UTC and keeps the viewer's clock in parentheses by default", () => {
    inTimeZone("Asia/Tokyo", () => {
      assert.equal(
        withoutZone(humanizeCron("0 14 * * *", t)),
        "Every day at 14:00 UTC (23:00)",
      );
    });
  });

  it("renders only the viewer's clock with localTime", () => {
    inTimeZone("Asia/Tokyo", () => {
      assert.equal(
        withoutZone(humanizeCron("0 14 * * *", t, { localTime: true })),
        "Every day at 23:00",
      );
    });
  });

  it("moves weekdays forward when the viewer's clock is a day ahead", () => {
    inTimeZone("Asia/Tokyo", () => {
      // Mon–Fri 20:00 UTC is Tue–Sat 05:00 in Tokyo.
      assert.equal(
        withoutZone(humanizeCron("0 20 * * 1-5", t, { localTime: true })),
        "weekday.tue·weekday.wed·weekday.thu·weekday.fri·weekday.sat at 05:00",
      );
      // Sat + Sun 20:00 UTC wraps to Sun + Mon.
      assert.equal(
        withoutZone(humanizeCron("0 20 * * 0,6", t, { localTime: true })),
        "weekday.sun·weekday.mon at 05:00",
      );
    });
  });

  it("moves weekdays back when the viewer's clock is a day behind", () => {
    inTimeZone("America/Los_Angeles", () => {
      // Monday 02:00 UTC is Sunday evening in Los Angeles (PDT or PST).
      assert.match(
        humanizeCron("0 2 * * 1", t, { localTime: true }),
        /^weekday\.sun at 1[89]:00 /,
      );
    });
  });

  it("keeps the full form for a monthly day that would move", () => {
    inTimeZone("Asia/Tokyo", () => {
      assert.equal(
        withoutZone(humanizeCron("0 20 1 * *", t, { localTime: true })),
        "Day 1 of each month at 20:00 UTC (05:00)",
      );
      assert.equal(
        withoutZone(humanizeCron("0 14 1 * *", t, { localTime: true })),
        "Day 1 of each month at 23:00",
      );
    });
  });

  it("shows bare times when the viewer's clock is UTC", () => {
    inTimeZone("UTC", () => {
      assert.equal(humanizeCron("0 14 * * *", t), "Every day at 14:00");
      assert.equal(humanizeCron("0 14 * * *", t, { localTime: true }), "Every day at 14:00");
    });
  });
});
