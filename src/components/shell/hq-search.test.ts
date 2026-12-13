import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesHqSearch, matchesHqSearchOnlyByHandle } from "./hq-search";

test("finds groups by display name or slug and agents by name or handle", () => {
  assert.equal(matchesHqSearch("一般", "一般", "general"), true);
  assert.equal(matchesHqSearch("#GENERAL", "一般", "general"), true);
  assert.equal(matchesHqSearch("@lark-f415", "lin.long の Lark スペシャリスト", "lark-f4153959"), true);
  assert.equal(matchesHqSearch("project-manager", "入金確認", "nyukin-kakunin"), false);
});

test("normalizes full-width input and composed Japanese text", () => {
  assert.equal(matchesHqSearch("＠ＬＡＲＫ", "山下のLark Leo", "lark-8c771f1e"), true);
  assert.equal(matchesHqSearch("エージェント", "エージェントマネージャー"), true);
});

test("matches all words across names and handles, treating punctuation literally", () => {
  assert.equal(matchesHqSearch("  Wei  @nyukin  ", "Wei の 入金確認", "nyukin-kakunin"), true);
  assert.equal(matchesHqSearch("Wei daily", "Wei の 入金確認", "nyukin-kakunin"), false);
  assert.equal(matchesHqSearch(".*", "Wei の 入金確認"), false);
});

test("empty input restores every row, including rows without a handle", () => {
  assert.equal(matchesHqSearch("  ", "一般", undefined), true);
  assert.equal(matchesHqSearch("", "山下のLark Leo"), true);
});

test("flags rows that only the handle explains, so the list can show it", () => {
  assert.equal(matchesHqSearchOnlyByHandle("@lark-8c", "山下のLark Leo", "lark-8c771f1e"), true);
  assert.equal(matchesHqSearchOnlyByHandle("Wei nyukin", "Wei の 入金確認", "nyukin-kakunin"), true);
  assert.equal(matchesHqSearchOnlyByHandle("#general", "一般", "general"), true);
  assert.equal(matchesHqSearchOnlyByHandle("lark", "山下のLark Leo", "lark-8c771f1e"), false);
  assert.equal(matchesHqSearchOnlyByHandle("daily", "Wei の 入金確認", "nyukin-kakunin"), false);
  assert.equal(matchesHqSearchOnlyByHandle("", "一般", "general"), false);
  assert.equal(matchesHqSearchOnlyByHandle("lark", "Leo", undefined), false);
});
