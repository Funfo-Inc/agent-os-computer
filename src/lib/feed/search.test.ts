import assert from "node:assert/strict";
import { test } from "node:test";
import { feedSearchCursor, feedSearchSnippet, normalizeFeedSearchQuery, parseFeedSearchCursor } from "./search";

test("search normalizes Japanese input without changing the original message", () => {
  assert.equal(normalizeFeedSearchQuery("　ｶﾞｲﾄﾞ　ＡＢＣ\n１２３　"), "ガイド ABC 123");
  const snippet = feedSearchSnippet("ｶﾞｲﾄﾞの入金状況を確認。ＡＢＣへ連絡", "ガイド 入金 確認 abc");
  assert.deepEqual(snippet.parts.filter((part) => part.match).map((part) => part.text), ["ｶﾞｲﾄﾞ", "入金", "確認", "ＡＢＣ"]);
  assert.equal(snippet.parts.map((part) => part.text).join(""), "ｶﾞｲﾄﾞの入金状況を確認。ＡＢＣへ連絡");
});

test("search snippets reveal late matches and handle overlapping keywords safely", () => {
  const snippet = feedSearchSnippet("前".repeat(350) + "売上_100% 売上", "売上 売上_100%");
  assert.equal(snippet.leadingEllipsis, true);
  assert.deepEqual(snippet.parts.filter((part) => part.match).map((part) => part.text), ["売上_100%", "売上"]);
  assert.equal(feedSearchSnippet("<script>alert(1)</script>", "script").parts.map((part) => part.text).join(""), "<script>alert(1)</script>");
  assert.equal(feedSearchSnippet("a".repeat(259) + "ｶﾞｲﾄﾞ", "").parts.map((part) => part.text).join(""), "a".repeat(259) + "ｶﾞ");
});

test("ranked search cursors preserve microseconds and reject malformed input", () => {
  const row = { match_rank: 2, created_at: "2026-09-25T03:00:00.123456+00:00", id: "00000000-0000-4000-8000-000000000031" };
  assert.deepEqual(parseFeedSearchCursor(feedSearchCursor(row)), { rank: 2, createdAt: row.created_at, id: row.id });
  for (const value of [null, "", `0|${row.created_at}|${row.id}`, `4|${row.created_at}|${row.id}`, `2|bad|${row.id}`, `2|${row.created_at}|${row.id}|extra`, `2),id.gt.0|${row.created_at}|${row.id}`]) {
    assert.equal(parseFeedSearchCursor(value), null);
  }
});
