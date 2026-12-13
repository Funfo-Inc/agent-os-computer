import assert from "node:assert/strict";
import test from "node:test";

import {
  commentCursor,
  MAX_COMMENT_PAGE_SIZE,
  olderThanCursorFilter,
  parseCommentCursor,
  parseCommentPageLimit,
  sortCommentsAscending,
} from "./comment-pagination";

const ID_A = "11111111-2222-4333-8444-555555555555";
const ID_B = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

test("an absent limit means the legacy full-history contract", () => {
  assert.equal(parseCommentPageLimit(null), null);
  assert.equal(parseCommentPageLimit(""), null);
});

test("garbage and non-positive limits are rejected", () => {
  assert.equal(parseCommentPageLimit("abc"), null);
  assert.equal(parseCommentPageLimit("0"), null);
  assert.equal(parseCommentPageLimit("-5"), null);
});

test("limits parse and clamp", () => {
  assert.equal(parseCommentPageLimit("50"), 50);
  assert.equal(parseCommentPageLimit("999999"), MAX_COMMENT_PAGE_SIZE);
});

test("cursors round-trip through the wire format", () => {
  const row = { created_at: "2026-08-13T05:23:11.123456+00:00", id: ID_A };
  assert.deepEqual(parseCommentCursor(commentCursor(row)), {
    createdAt: row.created_at,
    id: row.id,
  });
});

test("malformed cursors are rejected instead of guessed at", () => {
  assert.equal(parseCommentCursor(null), null);
  assert.equal(parseCommentCursor(""), null);
  assert.equal(parseCommentCursor("no-separator"), null);
  assert.equal(parseCommentCursor(`|${ID_A}`), null);
  assert.equal(parseCommentCursor("2026-08-13T05:23:11+00:00|not-a-uuid"), null);
  assert.equal(parseCommentCursor(`not a timestamp|${ID_A}`), null);
  // A timestamp smuggling filter syntax fails Date.parse, so it can't reach
  // the PostgREST filter string.
  assert.equal(parseCommentCursor(`2026-08-13,id.gt.0|${ID_A}`), null);
});

test("olderThanCursorFilter spells out the tuple comparison", () => {
  const filter = olderThanCursorFilter({
    createdAt: "2026-08-13T05:23:11+00:00",
    id: ID_A,
  });
  assert.equal(
    filter,
    `created_at.lt.2026-08-13T05:23:11+00:00,and(created_at.eq.2026-08-13T05:23:11+00:00,id.lt.${ID_A})`,
  );
});

test("sortCommentsAscending orders by created_at with id as the tie-break", () => {
  const rows = [
    { created_at: "2026-08-13T05:00:02+00:00", id: ID_A },
    { created_at: "2026-08-13T05:00:01+00:00", id: ID_B },
    { created_at: "2026-08-13T05:00:01+00:00", id: ID_A },
  ];
  assert.deepEqual(
    sortCommentsAscending(rows).map((row) => `${row.created_at}|${row.id}`),
    [
      `2026-08-13T05:00:01+00:00|${ID_A}`,
      `2026-08-13T05:00:01+00:00|${ID_B}`,
      `2026-08-13T05:00:02+00:00|${ID_A}`,
    ],
  );
});

test("sortCommentsAscending does not mutate its input", () => {
  const rows = [
    { created_at: "2026-08-13T05:00:02+00:00", id: ID_A },
    { created_at: "2026-08-13T05:00:01+00:00", id: ID_B },
  ];
  const copy = [...rows];
  sortCommentsAscending(rows);
  assert.deepEqual(rows, copy);
});
