import assert from "node:assert/strict";
import { test } from "node:test";
import { pendingRunUserMessage } from "./pending-run-message";

test("a user message is available before memory commits the turn", () => {
  assert.deepEqual(pendingRunUserMessage({
    id: "run-2", createdAt: "2026-09-16T06:13:14Z",
    messages: [{ role: "user", content: "Spring airline is in which group?", privateField: "omit" }],
  }), {
    id: "pending_user_run-2", role: "user", createdAt: "2026-09-16T06:13:14Z",
    content: "Spring airline is in which group?",
  });
});

test("attachment-only and mixed messages use the history normalizer's parts shape", () => {
  for (const parts of [
    [{ type: "image", image: "https://example.com/photo.png" }],
    [{ type: "text", text: "check this" }, { type: "file", data: "https://example.com/report.pdf", mediaType: "application/pdf" }],
  ]) {
    const row = pendingRunUserMessage({ id: "run", createdAt: "now", messages: [{ role: "user", content: parts }] });
    assert.deepEqual(row?.content, { parts });
  }
});

test("context and assistant messages never become a pending user bubble", () => {
  for (const messages of [null, {}, [{ role: "system", content: "private instructions" }], [{ role: "assistant", content: "answer" }]]) {
    assert.equal(pendingRunUserMessage({ id: "run", createdAt: "now", messages }), null);
  }
});
