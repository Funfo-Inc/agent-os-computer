import assert from "node:assert/strict";
import { test } from "node:test";

import { sortThreadsByRecency } from "./thread-order";

import type { ChatConversation } from "@/components/shell/types";

function thread(id: string, lastMessageAt?: string | null): ChatConversation {
  return { id, lastMessageAt } as ChatConversation;
}

const ids = (rows: ChatConversation[]) => rows.map((row) => row.id);

test("a session appended after page load sorts above older ones", () => {
  // The sessions poll pushes a newly-seen session to the END of the array.
  const rows = [
    thread("aug-14", "2026-08-14T09:00:00.000Z"),
    thread("aug-13", "2026-08-13T09:00:00.000Z"),
    thread("today", "2026-09-29T08:56:00.000Z"),
  ];
  assert.deepEqual(ids(sortThreadsByRecency(rows)), ["today", "aug-14", "aug-13"]);
});

test("a known thread with new activity moves up", () => {
  const rows = [
    thread("a", "2026-09-29T10:00:00.000Z"),
    thread("b", "2026-09-29T11:30:00.000Z"),
  ];
  assert.deepEqual(ids(sortThreadsByRecency(rows)), ["b", "a"]);
});

test("unsent local threads stay on top in their incoming order", () => {
  const rows = [
    thread("persisted", "2026-09-29T10:00:00.000Z"),
    thread("new-2"),
    thread("new-1", null),
  ];
  assert.deepEqual(ids(sortThreadsByRecency(rows)), ["new-2", "new-1", "persisted"]);
});

test("only local drafts float above dated sessions, including on legacy rows", () => {
  const rows = [
    { ...thread("undated"), persisted: true },
    { ...thread("creation-only"), persisted: true, createdAt: "2026-09-20T00:00:00Z" },
    thread("recent", "2026-09-29T09:00:00Z"),
    { ...thread("draft", "2026-09-01T00:00:00Z"), persisted: false },
  ];
  assert.deepEqual(ids(sortThreadsByRecency(rows)), ["draft", "recent", "creation-only", "undated"]);
});

test("compares instants, not strings, across offset formats", () => {
  const rows = [
    thread("utc-9am", "2026-09-29T09:00:00+00:00"),
    // 17:30 JST = 08:30 UTC — earlier, despite the larger string.
    thread("jst-830am-utc", "2026-09-29T17:30:00+09:00"),
  ];
  assert.deepEqual(ids(sortThreadsByRecency(rows)), ["utc-9am", "jst-830am-utc"]);
});

test("ties and unreadable timestamps keep a stable order at the bottom", () => {
  const rows = [
    thread("bad", "not-a-date"),
    thread("tie-1", "2026-09-29T09:00:00.000Z"),
    thread("tie-2", "2026-09-29T09:00:00.000Z"),
  ];
  assert.deepEqual(ids(sortThreadsByRecency(rows)), ["tie-1", "tie-2", "bad"]);
});

test("does not mutate its input", () => {
  const rows = [thread("old", "2026-01-01T00:00:00Z"), thread("new", "2026-09-01T00:00:00Z")];
  sortThreadsByRecency(rows);
  assert.deepEqual(ids(rows), ["old", "new"]);
});
