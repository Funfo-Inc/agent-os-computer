import assert from "node:assert/strict";
import test from "node:test";

import { hotWindow, splitDayRange, stitchedHasMore, stitchedPage, traceWindow } from "./trace-range";

test("a range is split at the day after the newest archived one", () => {
  // Nothing archived yet: all hot.
  assert.deepEqual(splitDayRange("2026-10-01", "2026-10-19", null), {
    archive: false,
    hot: { startDay: "2026-10-01", endDay: "2026-10-19" },
  });
  // Entirely archived.
  assert.deepEqual(splitDayRange("2026-09-01", "2026-09-21", "2026-10-18"), {
    archive: true,
    hot: null,
  });
  // Straddling: archive over the whole range, hot from the day after.
  assert.deepEqual(splitDayRange("2026-10-12", "2026-10-25", "2026-10-18"), {
    archive: true,
    hot: { startDay: "2026-10-19", endDay: "2026-10-25" },
  });
  // The day right after the newest partition still asks the archive (a
  // recovered morning folded into the partition before it lives there).
  assert.deepEqual(splitDayRange("2026-10-19", "2026-10-19", "2026-10-18"), {
    archive: true,
    hot: { startDay: "2026-10-19", endDay: "2026-10-19" },
  });
  // Further out is hot only.
  assert.deepEqual(splitDayRange("2026-10-21", "2026-10-25", "2026-10-18"), {
    archive: false,
    hot: { startDay: "2026-10-21", endDay: "2026-10-25" },
  });
});

test("stitched pages run through the hot store first, then the archive", () => {
  // 30 hot rows at 25 a page: hot pages 0–1 (the second short), archive from 2.
  assert.deepEqual(stitchedPage(0, 25, 30), { lane: "hot", page: 0 });
  assert.deepEqual(stitchedPage(1, 25, 30), { lane: "hot", page: 1 });
  assert.deepEqual(stitchedPage(2, 25, 30), { lane: "archive", page: 0 });
  assert.deepEqual(stitchedPage(4, 25, 30), { lane: "archive", page: 2 });
  // No hot rows: straight to the archive.
  assert.deepEqual(stitchedPage(0, 25, 0), { lane: "archive", page: 0 });

  // 2 hot pages + 3 archive pages (60 rows) = pages 0–4.
  assert.equal(stitchedHasMore(3, 25, 30, 60), true);
  assert.equal(stitchedHasMore(4, 25, 30, 60), false);
  assert.equal(stitchedHasMore(0, 25, 10, 0), false);
});

test("a local-day window keeps its instants and keys on the UTC days it touches", () => {
  // JST 10/01–10/18 = 09-30T15:00Z … 10-18T14:59:59.999Z.
  const jst = traceWindow("2026-10-01", "2026-10-18", "2026-09-30T15:00:00.000Z", "2026-10-18T14:59:59.999Z");
  assert.deepEqual(jst, {
    start: "2026-09-30T15:00:00.000Z",
    end: "2026-10-18T14:59:59.999Z",
    startDay: "2026-09-30",
    endDay: "2026-10-18",
  });
  // Days alone stay whole UTC days.
  assert.deepEqual(traceWindow("2026-10-01", "2026-10-18", null, null), {
    start: "2026-10-01T00:00:00.000Z",
    end: "2026-10-18T23:59:59.999Z",
    startDay: "2026-10-01",
    endDay: "2026-10-18",
  });
  assert.equal(traceWindow("2026-10-18", "2026-10-01", null, null), null);
  assert.equal(traceWindow("", "", "2026-10-18T00:00:00Z", "2026-10-01T00:00:00Z"), null);

  // The hot slice starts at the hot store's first UTC day, or later.
  assert.deepEqual(hotWindow(jst!, { startDay: "2026-10-19" }), {
    start: "2026-10-19T00:00:00.000Z",
    end: "2026-10-18T14:59:59.999Z",
  });
  assert.deepEqual(hotWindow(jst!, { startDay: "2026-09-01" }), {
    start: "2026-09-30T15:00:00.000Z",
    end: "2026-10-18T14:59:59.999Z",
  });
});
