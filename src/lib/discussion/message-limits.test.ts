import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MAX_DISCUSSION_MESSAGE_CHARS,
  isLongComposerPaste,
  pasteFitsInline,
  readDiscussionBody,
} from "@/lib/discussion/message-limits";

test("long paste conversion starts at 5,000 characters or 100 lines", () => {
  assert.equal(isLongComposerPaste(""), false);
  assert.equal(isLongComposerPaste("日".repeat(4_999)), false);
  assert.equal(isLongComposerPaste("日".repeat(5_000)), true);
  assert.equal(isLongComposerPaste("x".repeat(50_001)), true);
  for (const newline of ["\n", "\r\n", "\r"]) {
    assert.equal(isLongComposerPaste(Array(99).fill("line").join(newline)), false);
    assert.equal(isLongComposerPaste(Array(100).fill("line").join(newline)), true);
  }
});

test("a message within the limit is stored whole, trimmed", () => {
  assert.deepEqual(readDiscussionBody("  hello  "), { ok: true, text: "hello" });
});

test("a message exactly at the limit is stored whole", () => {
  const text = "x".repeat(MAX_DISCUSSION_MESSAGE_CHARS);
  assert.deepEqual(readDiscussionBody(text), { ok: true, text });
});

test("an over-long message is refused, never stored as a prefix", () => {
  // The bug this guards: the routes used to keep the first 10,000 characters
  // and drop the rest without a word.
  const result = readDiscussionBody("y".repeat(MAX_DISCUSSION_MESSAGE_CHARS + 1));
  assert.equal(result.ok, false);
  assert.equal(result.ok ? null : result.status, 413);
});

test("the limit is counted after trimming", () => {
  const text = `  ${"z".repeat(MAX_DISCUSSION_MESSAGE_CHARS)}\n\n`;
  assert.equal(readDiscussionBody(text).ok, true);
});

test("an empty or missing body is a 400", () => {
  for (const value of ["", "   ", undefined, null, 42]) {
    const result = readDiscussionBody(value);
    assert.equal(result.ok ? null : result.status, 400);
  }
});

test("the limit is well above the old silent 10,000-character cut", () => {
  assert.ok(MAX_DISCUSSION_MESSAGE_CHARS >= 50_000);
});

test("a paste stays inline only while the whole message fits the limit", () => {
  assert.equal(pasteFitsInline(0, MAX_DISCUSSION_MESSAGE_CHARS), true);
  assert.equal(pasteFitsInline(0, MAX_DISCUSSION_MESSAGE_CHARS + 1), false);
  // A long draft leaves less room: the same paste becomes a file.
  assert.equal(pasteFitsInline(1_000, MAX_DISCUSSION_MESSAGE_CHARS - 500), false);
});
