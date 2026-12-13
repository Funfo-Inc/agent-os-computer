import assert from "node:assert/strict";
import { test } from "node:test";

import { groupForDisplay, MESSAGE_GROUP_WINDOW_MS } from "./grouping";

type Row = { created_at: string; author: string };

const authorOf = (row: Row) => ({
  key: row.author,
  name: row.author,
  avatarUrl: null,
  isAgent: false,
  agentSlug: null,
});

/** `at` is minutes past a fixed local midnight, so the day math is unambiguous. */
function row(author: string, minutes: number, day = 10): Row {
  const date = new Date(2026, 6, day, 0, minutes, 0);
  return { created_at: date.toISOString(), author };
}

test("consecutive messages by one author inside the window are continuations", () => {
  const rows = groupForDisplay([row("a", 0), row("a", 1), row("b", 2)], authorOf);
  assert.deepEqual(
    rows.map((r) => r.grouped),
    [false, true, false],
  );
});

test("a gap wider than the grouping window starts a new run", () => {
  const gap = MESSAGE_GROUP_WINDOW_MS / 60_000 + 1;
  const rows = groupForDisplay([row("a", 0), row("a", gap)], authorOf);
  assert.deepEqual(
    rows.map((r) => r.grouped),
    [false, false],
  );
});

test("the first row of each calendar day carries the divider", () => {
  const rows = groupForDisplay([row("a", 0, 10), row("a", 1, 10), row("a", 2, 11)], authorOf);
  assert.deepEqual(
    rows.map((r) => r.newDay),
    [true, false, true],
  );
});

test("a day change breaks a run even inside the grouping window", () => {
  // 23:59 and 00:01 are two minutes apart but belong to different days.
  const rows = groupForDisplay([row("a", 23 * 60 + 59, 10), row("a", 1, 11)], authorOf);
  assert.deepEqual(
    rows.map((r) => r.grouped),
    [false, false],
  );
});

// The newest-first channel hands the same list in reverse, and both rules have
// to read down the page rather than forward in time: the header belongs on the
// newest message of a run, the divider above the newest message of a day.
test("newest-first groups against the row above, not the earlier message", () => {
  const chronological = [row("a", 0), row("a", 1), row("b", 2)];
  const rows = groupForDisplay([...chronological].reverse(), authorOf);
  assert.deepEqual(
    rows.map((r) => r.grouped),
    [false, false, true],
  );
});

test("newest-first puts each day's divider on that day's newest message", () => {
  const chronological = [row("a", 0, 10), row("a", 1, 11), row("a", 2, 11)];
  const rows = groupForDisplay([...chronological].reverse(), authorOf);
  assert.deepEqual(
    rows.map((r) => ({ newDay: r.newDay, at: r.message.created_at })),
    [
      { newDay: true, at: chronological[2].created_at },
      { newDay: false, at: chronological[1].created_at },
      { newDay: true, at: chronological[0].created_at },
    ],
  );
});
