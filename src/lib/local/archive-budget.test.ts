import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_LOCAL_ARCHIVE_MAX_BYTES,
  localArchiveMaxBytes,
  piecesOverBudget,
} from "./archive-budget";

const MB = 1024 * 1024;

test("the limit comes from LOCAL_ARCHIVE_MAX_BYTES, else the default", () => {
  assert.equal(localArchiveMaxBytes({}), DEFAULT_LOCAL_ARCHIVE_MAX_BYTES);
  assert.equal(localArchiveMaxBytes({ LOCAL_ARCHIVE_MAX_BYTES: "52428800" }), 50 * MB);
  assert.equal(localArchiveMaxBytes({ LOCAL_ARCHIVE_MAX_BYTES: " 0 " }), 0);
});

test("a value that is not a whole number of bytes falls back to the default, never to no limit", () => {
  for (const value of ["", "100MB", "-1", "1.5", "abc", "999999999999999999999999"]) {
    assert.equal(localArchiveMaxBytes({ LOCAL_ARCHIVE_MAX_BYTES: value }), DEFAULT_LOCAL_ARCHIVE_MAX_BYTES, value);
  }
});

test("nothing is dropped while everything fits", () => {
  const pieces = [
    { id: "a", day: "2026-01-01", bytes: 10 * MB },
    { id: "b", day: "2026-01-02", bytes: 20 * MB },
  ];
  assert.deepEqual(piecesOverBudget(pieces, 30 * MB), []);
});

test("the oldest days go first and the newest stay", () => {
  const pieces = [
    { id: "old", day: "2026-01-01", bytes: 40 * MB },
    { id: "mid", day: "2026-01-02", bytes: 40 * MB },
    { id: "new", day: "2026-01-03", bytes: 40 * MB },
  ];
  assert.deepEqual(
    piecesOverBudget(pieces, 100 * MB).map((p) => p.id),
    ["old"],
  );
});

test("a day is kept or dropped whole, whatever its pieces", () => {
  const pieces = [
    { id: "old-spans", day: "2026-01-01", bytes: 30 * MB },
    { id: "old-logs", day: "2026-01-01", bytes: 5 * MB },
    { id: "new-spans", day: "2026-01-02", bytes: 60 * MB },
    { id: "new-logs", day: "2026-01-02", bytes: 20 * MB },
  ];
  // The new day (80) fits; the old day (35) would pass 100, so both of its pieces go.
  assert.deepEqual(
    piecesOverBudget(pieces, 100 * MB).map((p) => p.id).sort(),
    ["old-logs", "old-spans"],
  );
});

test("once a day does not fit, every older day goes too, even a small one", () => {
  const pieces = [
    { id: "tiny-oldest", day: "2026-01-01", bytes: 1 * MB },
    { id: "big", day: "2026-01-02", bytes: 90 * MB },
    { id: "new", day: "2026-01-03", bytes: 50 * MB },
  ];
  assert.deepEqual(
    piecesOverBudget(pieces, 100 * MB).map((p) => p.id).sort(),
    ["big", "tiny-oldest"],
  );
});

test("a limit of zero keeps no archive", () => {
  const pieces = [
    { id: "a", day: "2026-01-01", bytes: 1 },
    { id: "b", day: "2026-01-02", bytes: 1 },
  ];
  assert.equal(piecesOverBudget(pieces, 0).length, 2);
});

test("one day larger than the whole limit is dropped", () => {
  assert.deepEqual(
    piecesOverBudget([{ id: "huge", day: "2026-01-01", bytes: 200 * MB }], 100 * MB).map((p) => p.id),
    ["huge"],
  );
});
