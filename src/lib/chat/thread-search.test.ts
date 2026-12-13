import assert from "node:assert/strict";
import { test } from "node:test";

import {
  composeAssistantErrorBody,
  composeReasoningBody,
  composeSendErrorBody,
  AGENT_OS_QUEUED_RUN_MARKER,
  AGENT_OS_QUEUED_THREAD_RUN_MARKER,
  AGENT_OS_STOPPED_RUN_MARKER,
} from "@/components/chat/message-transforms";
import {
  countOccurrences,
  findThreadMatches,
  threadSearchText,
  type SearchableThreadMessage,
} from "@/lib/chat/thread-search";

function user(id: string, content: unknown): SearchableThreadMessage {
  return { id, role: "user", content };
}

function assistant(id: string, content: unknown): SearchableThreadMessage {
  return { id, role: "assistant", content };
}

test("matching is case-insensitive and spans both roles", () => {
  const hits = findThreadMatches(
    [
      user("m1", "Where did the INVOICE go?"),
      assistant("m2", "The invoice is in Drive."),
      assistant("m3", "Nothing relevant here."),
    ],
    "invoice",
  );
  assert.deepEqual(
    hits.map((hit) => hit.messageId),
    ["m1", "m2"],
  );
  assert.deepEqual(
    hits.map((hit) => hit.role),
    ["user", "assistant"],
  );
});

test("a hit carries the index the chat view renders it at", () => {
  const hits = findThreadMatches(
    [assistant("m1", "no"), assistant("m2", "no"), user("m3", "yes")],
    "yes",
  );
  assert.deepEqual(hits, [{ messageId: "m3", index: 2, role: "user", count: 1 }]);
});

test("repeated occurrences in one message stay one hit", () => {
  const hits = findThreadMatches([assistant("m1", "log log log")], "log");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].count, 3);
});

test("an empty or whitespace query matches nothing", () => {
  const messages = [user("m1", "anything")];
  assert.deepEqual(findThreadMatches(messages, ""), []);
  assert.deepEqual(findThreadMatches(messages, "   "), []);
});

test("only the text parts of a multi-part user message are searched", () => {
  const message = user("m1", [
    { type: "image", source: { type: "url", value: "https://r2/invoice.png" } },
    { type: "text", text: "here is the receipt" },
  ]);
  assert.equal(threadSearchText(message), "here is the receipt");
  // The attachment URL is metadata, not prose the bubble renders.
  assert.deepEqual(findThreadMatches([message], "r2"), []);
});

test("tool, approval and system rows are not searchable", () => {
  // Tool calls ride on an assistant row whose content is empty, and the
  // card's arguments never become bubble prose.
  assert.equal(threadSearchText({ id: "m1", role: "assistant", content: "" }), "");
  assert.equal(threadSearchText({ id: "m2", role: "tool", content: "invoice" }), "");
  assert.equal(threadSearchText({ id: "m3", role: "system", content: "invoice" }), "");
});

test("content sentinels never count as matches", () => {
  // Each of these renders as a chip or a card built from its payload, so a
  // query hitting the raw marker would park on a bubble showing no match.
  for (const body of [
    AGENT_OS_STOPPED_RUN_MARKER,
    AGENT_OS_QUEUED_RUN_MARKER,
    AGENT_OS_QUEUED_THREAD_RUN_MARKER,
    composeSendErrorBody({ reason: "Runtime unreachable", canRetry: true }),
    composeAssistantErrorBody({ reason: "Model refused" }),
  ]) {
    assert.equal(threadSearchText(assistant("m1", body)), "");
  }
});

test("the reasoning prefix is stripped but its answer stays searchable", () => {
  const body = composeReasoningBody(
    { text: "thinking about the invoice", active: false },
    "The invoice is paid.",
  );
  assert.equal(threadSearchText(assistant("m1", body)), "The invoice is paid.");
  // The thinking text lives in a collapsed disclosure — a hit there would be
  // invisible, so it is deliberately out of scope.
  assert.deepEqual(findThreadMatches([assistant("m1", body)], "thinking about"), []);
  assert.equal(findThreadMatches([assistant("m1", body)], "paid").length, 1);
});

test("a reasoning-only turn has nothing to search", () => {
  const body = composeReasoningBody({ text: "still working", active: true }, "");
  assert.equal(threadSearchText(assistant("m1", body)), "");
});

test("mention markup is dropped, a slash command's prompt is kept", () => {
  const mention = user("m1", "<agent-mention>Research Analyst</agent-mention> go");
  assert.equal(threadSearchText(mention), "go");
  const command = user("m2", "<create-skill>\nbuild an invoice parser\n</create-skill>");
  assert.match(threadSearchText(command), /build an invoice parser/);
  const dock = user("m3", "Plan it\n\n<dock-reply>\nOnly your final message is shown.\n</dock-reply>");
  assert.equal(threadSearchText(dock), "Plan it");
});

test("countOccurrences counts non-overlapping runs", () => {
  assert.equal(countOccurrences("aaaa", "aa"), 2);
  assert.equal(countOccurrences("abc", "z"), 0);
  assert.equal(countOccurrences("abc", ""), 0);
});
