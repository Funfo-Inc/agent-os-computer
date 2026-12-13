import assert from "node:assert/strict";
import { test } from "node:test";

import {
  BATCH_MAX_CHARS,
  batchNote,
  fitMessagesToBudget,
  normalizeThreadMessages,
  parseThreadWindow,
  readThreadsWithinBudget,
  SUMMARY_ERROR_MAX_CHARS,
  threadWindowFilter,
  toolCallFromPart,
  type ThreadFetchMessage,
  type ThreadRead,
} from "./thread-transcript.js";

const TOOL = "agent_thread_fetch";

/** A stored row: the message store's own shape, parts under `content`. */
const stored = (id: string, role: string, parts: unknown[], createdAt = "2026-11-27T01:00:00.000Z") => ({
  id,
  role,
  createdAt,
  content: { format: 2, parts },
});

const invocation = (over: Record<string, unknown>) => ({
  type: "tool-invocation",
  toolInvocation: { toolCallId: "call-1", toolName: "exa_web_search", args: { query: "ramen" }, ...over },
});

test("a finished call comes back whole by default", () => {
  const [message] = normalizeThreadMessages({
    uiMessages: null,
    messages: [
      stored("m1", "assistant", [
        { type: "step-start" },
        invocation({ state: "result", result: { hits: ["a", "b"] } }),
        { type: "text", text: "Two places found." },
      ]),
    ],
  });
  assert.equal(message?.text, "Two places found.");
  assert.deepEqual(message?.tool_calls, [
    { tool_call_id: "call-1", name: "exa_web_search", status: "ok", args: { query: "ramen" }, result: { hits: ["a", "b"] } },
  ]);
});

test("summary keeps the name and the outcome, and drops arguments and output", () => {
  const big = "x".repeat(50_000);
  const body = {
    messages: [
      stored("m1", "user", [{ type: "text", text: "Find ramen." }]),
      stored("m2", "assistant", [
        invocation({ state: "result", result: { page: big } }),
        invocation({ toolCallId: "call-2", toolName: "browser_open", args: { url: big }, state: "output-error", errorText: "net::ERR_TIMED_OUT" }),
        { type: "text", text: "The page did not load." },
      ]),
    ],
  };
  const summary = normalizeThreadMessages(body, "summary");
  assert.deepEqual(summary[1]?.tool_calls, [
    { tool_call_id: "call-1", name: "exa_web_search", status: "ok" },
    { tool_call_id: "call-2", name: "browser_open", status: "err", error: "net::ERR_TIMED_OUT" },
  ]);
  // What the person and the agent said is untouched.
  assert.deepEqual(summary.map((m) => m.text), ["Find ramen.", "The page did not load."]);
  assert.ok(JSON.stringify(summary).length < 600);
  assert.ok(JSON.stringify(normalizeThreadMessages(body)).length > 100_000);
});

test("a failed call is err with its reason, never running", () => {
  // How the message store keeps a tool that threw.
  assert.deepEqual(toolCallFromPart(invocation({ state: "output-error", errorText: "x_post failed (HTTP 403): duplicate" })), {
    tool_call_id: "call-1",
    name: "exa_web_search",
    status: "err",
    args: { query: "ramen" },
    error: "x_post failed (HTTP 403): duplicate",
  });
  // A failed call with no text still reads as failed.
  assert.equal(toolCallFromPart(invocation({ state: "output-error" }))?.error, "Tool failed.");
  // The same call after a client-shaped conversion: settled, flagged, reason in the result.
  const converted = toolCallFromPart(invocation({ state: "result", isError: true, result: "boom" }));
  assert.equal(converted?.status, "err");
  assert.equal(converted?.error, "boom");
  assert.equal(converted?.result, undefined);
  // An older row with the reason in `error`.
  assert.equal(toolCallFromPart(invocation({ state: "result", error: "old failure" }))?.status, "err");
  assert.equal(toolCallFromPart(invocation({ state: "call", error: { message: "nested" } }))?.error, "nested");
});

test("a declined approval is err; a call still waiting is running", () => {
  const denied = toolCallFromPart(invocation({ state: "output-denied", approval: { reason: "Not this account." } }));
  assert.equal(denied?.status, "err");
  assert.equal(denied?.error, "Not this account.");
  assert.equal(toolCallFromPart(invocation({ state: "output-denied" }))?.error, "The tool call was declined.");
  // agent_assessment reads `running` as "stopped on an approval nobody can give".
  assert.equal(toolCallFromPart(invocation({ state: "call" }))?.status, "running");
  assert.equal(toolCallFromPart(invocation({ state: "approval-requested" }))?.status, "running");
});

test("an output that only looks like a failure is ok", () => {
  for (const result of ["Tool failed.", { status: "error", message: "no rows" }, { error: "not found" }, { ok: false }]) {
    const call = toolCallFromPart(invocation({ state: "result", result }));
    assert.equal(call?.status, "ok", JSON.stringify(result));
    assert.equal(call?.error, undefined);
    assert.deepEqual(call?.result, result);
  }
});

test("a long error is cut in summary and whole in full", () => {
  const errorText = `Command failed: ${"e".repeat(5000)}`;
  const part = invocation({ state: "output-error", errorText });
  assert.equal(toolCallFromPart(part)?.error, errorText);
  const short = toolCallFromPart(part, "summary")?.error ?? "";
  assert.ok(short.startsWith(errorText.slice(0, SUMMARY_ERROR_MAX_CHARS)));
  assert.match(short, /more characters; fetch with tool_calls "full"/);
  assert.ok(short.length < SUMMARY_ERROR_MAX_CHARS + 100);
});

test("client-shaped tool parts read the same; a model message's parts are not calls", () => {
  const [message] = normalizeThreadMessages({
    uiMessages: [
      {
        id: "m1",
        role: "assistant",
        createdAt: "2026-11-27T01:00:00.000Z",
        parts: [
          { type: "tool-group_read", toolCallId: "c1", state: "output-available", input: { group: "sales" }, output: { posts: [] } },
          { type: "tool-group_post", toolCallId: "c2", state: "output-error", input: { group: "sales" }, errorText: "not a member" },
          { type: "text", text: "Could not post." },
        ],
      },
    ],
    messages: [],
  });
  assert.deepEqual(message?.tool_calls, [
    { tool_call_id: "c1", name: "group_read", status: "ok", args: { group: "sales" }, result: { posts: [] } },
    { tool_call_id: "c2", name: "group_post", status: "err", args: { group: "sales" }, error: "not a member" },
  ]);
  assert.equal(toolCallFromPart({ type: "tool-result", toolCallId: "c3", toolName: "x", result: 1 }), null);
  assert.equal(toolCallFromPart({ type: "text", text: "tool-invocation" }), null);
  assert.equal(toolCallFromPart({ type: "tool-invocation", toolInvocation: { toolName: "no id" } }), null);
});

test("a null uiMessages falls back to the stored rows, and nothing is never an error", () => {
  const rows = [stored("m1", "user", [{ type: "text", text: "hi" }])];
  assert.equal(normalizeThreadMessages({ uiMessages: null, messages: rows }).length, 1);
  assert.equal(normalizeThreadMessages({ uiMessages: [], messages: rows }).length, 1);
  assert.deepEqual(normalizeThreadMessages({ uiMessages: null, messages: [] }), []);
  assert.deepEqual(normalizeThreadMessages({}), []);
  // Rows without an id or a known role are left out, not guessed at.
  assert.deepEqual(normalizeThreadMessages({ messages: [{ role: "user" }, { id: "x", role: "signal" }] }), []);
});

test("a window is the instants the store compares, from included and to not", () => {
  const window = parseThreadWindow(TOOL, "2026-11-27T00:00:00+09:00", "2026-11-28T00:00:00+09:00");
  assert.deepEqual(window, { start: "2026-11-26T15:00:00.000Z", end: "2026-11-27T15:00:00.000Z" });
  assert.deepEqual(JSON.parse(threadWindowFilter(window!)), {
    dateRange: { start: "2026-11-26T15:00:00.000Z", end: "2026-11-27T15:00:00.000Z", endExclusive: true },
  });
  // One side is enough: "the past hour" has no end.
  assert.deepEqual(parseThreadWindow(TOOL, "2026-11-27T09:00:00Z"), { start: "2026-11-27T09:00:00.000Z" });
  assert.deepEqual(JSON.parse(threadWindowFilter({ start: "2026-11-27T09:00:00.000Z" })), {
    dateRange: { start: "2026-11-27T09:00:00.000Z" },
  });
  assert.deepEqual(parseThreadWindow(TOOL, undefined, "2026-11-27T09:00:00-05:00"), { end: "2026-11-27T14:00:00.000Z" });
  assert.equal(parseThreadWindow(TOOL), null);
  assert.equal(parseThreadWindow(TOOL, " ", ""), null);
});

test("a time that doesn't say its timezone is refused, not read as UTC", () => {
  for (const bad of ["2026-11-27", "2026-11-27T00:00:00", "2026-11-27 00:00", "today", "1764201600000"]) {
    assert.throws(() => parseThreadWindow(TOOL, bad), /agent_thread_fetch: `from` must be an ISO 8601 date-time with a UTC offset/, bad);
  }
  assert.throws(() => parseThreadWindow(TOOL, undefined, "yesterday"), /`to` must be/);
  assert.throws(
    () => parseThreadWindow(TOOL, "2026-11-28T00:00:00+09:00", "2026-11-27T00:00:00+09:00"),
    /`from` must be earlier than `to`/,
  );
  assert.throws(() => parseThreadWindow(TOOL, "2026-11-27T00:00:00Z", "2026-11-27T09:00:00+09:00"), /earlier than/);
});

const message = (id: string, text: string, role: ThreadFetchMessage["role"] = "assistant"): ThreadFetchMessage => ({
  id,
  role,
  created_at: "2026-11-27T00:30:00.000Z",
  text,
});

const read = (messages: ThreadFetchMessage[], over: Partial<ThreadRead> = {}): ThreadRead => ({
  agent_slug: "sales-sam",
  channel_platform: null,
  run_surface: null,
  total: messages.length,
  has_more: false,
  messages,
  ...over,
});

test("fitMessagesToBudget keeps the newest messages, then shortens the last one standing", () => {
  const messages = Array.from({ length: 6 }, (_, i) => message(`m${i}`, "z".repeat(1000)));
  const whole = fitMessagesToBudget(messages, 100_000);
  assert.deepEqual([whole.messages.length, whole.dropped, whole.cut], [6, 0, false]);

  const some = fitMessagesToBudget(messages, 3500);
  assert.deepEqual(some.messages.map((m) => m.id), ["m3", "m4", "m5"]);
  assert.deepEqual([some.dropped, some.cut], [3, false]);

  const heavy: ThreadFetchMessage = {
    ...message("big", "short answer"),
    tool_calls: [{ tool_call_id: "c1", name: "browser_open", status: "err", args: { url: "u".repeat(50_000) }, error: "timed out" }],
  };
  const slim = fitMessagesToBudget([message("old", "old"), heavy], 2000);
  assert.deepEqual([slim.dropped, slim.cut], [1, true]);
  assert.deepEqual(slim.messages[0]?.tool_calls, [{ tool_call_id: "c1", name: "browser_open", status: "err", error: "timed out" }]);
  assert.equal(slim.messages[0]?.text, "short answer");

  const wordy = fitMessagesToBudget([message("long", "w".repeat(50_000))], 2000);
  assert.equal(wordy.cut, true);
  assert.ok(JSON.stringify(wordy.messages).length <= 2000);
  assert.match(wordy.messages[0]?.text ?? "", /more characters not shown/);

  assert.deepEqual(fitMessagesToBudget([], 10), { messages: [], dropped: 0, cut: false });
});

test("several threads are read in the order asked, each id once", async () => {
  const asked: string[] = [];
  const out = await readThreadsWithinBudget(["b", "a", "b", "c"], async (threadId) => {
    asked.push(threadId);
    return read([message(`${threadId}-1`, `from ${threadId}`)], threadId === "c" ? { channel_platform: "line", has_more: true } : {});
  });
  assert.deepEqual(asked.sort(), ["a", "b", "c"]);
  assert.deepEqual(out.threads.map((t) => [t.thread_id, t.messages[0]?.text, t.channel_platform, t.has_more]), [
    ["b", "from b", null, false],
    ["a", "from a", null, false],
    ["c", "from c", "line", true],
  ]);
  assert.deepEqual([out.notRead, out.cut], [[], false]);
});

test("a full answer names the threads left, and stops reading", async () => {
  const asked: string[] = [];
  const ids = ["a", "b", "c", "d", "e", "f", "g", "h", "i"];
  const out = await readThreadsWithinBudget(ids, async (threadId) => {
    asked.push(threadId);
    return read([message(`${threadId}-1`, "x".repeat(50_000))]);
  });
  assert.deepEqual(out.threads.map((t) => t.thread_id), ["a", "b"]);
  assert.deepEqual(out.notRead, ["c", "d", "e", "f", "g", "h", "i"]);
  assert.ok(JSON.stringify(out.threads.map((t) => t.messages)).length <= BATCH_MAX_CHARS);
  // Read four at a time, so the second group was never started.
  assert.deepEqual(asked.sort(), ["a", "b", "c", "d"]);
});

test("the first thread is always returned, cut to its newest messages if it has to be", async () => {
  const many = Array.from({ length: 40 }, (_, i) => message(`m${i}`, `${i}:${"y".repeat(9_000)}`));
  const out = await readThreadsWithinBudget(["huge", "small"], async (threadId) =>
    read(threadId === "huge" ? many : [message("s1", "ok")]),
  );
  const huge = out.threads[0]!;
  assert.ok(huge.messages.length > 5 && huge.messages.length < 40);
  assert.equal(huge.messages.at(-1)?.id, "m39");
  assert.equal(huge.has_more, true);
  assert.equal(huge.total, 40);
  // The small one still fits in what the cut left free.
  assert.deepEqual(out.threads.map((t) => t.thread_id), ["huge", "small"]);
  assert.deepEqual(out.notRead, []);
  assert.ok(JSON.stringify(out.threads.map((t) => t.messages)).length <= BATCH_MAX_CHARS);

  const tight = await readThreadsWithinBudget(["one"], async () => read([message("w", "w".repeat(5000))]), { budget: 1000 });
  assert.equal(tight.cut, true);
  assert.equal(tight.threads[0]?.messages.length, 1);
});

test("a thread that cannot be read keeps its error and costs the others nothing", async () => {
  const out = await readThreadsWithinBudget(["gone", "fine", "empty"], async (threadId) => {
    if (threadId === "gone") throw new Error("agent_thread_fetch: forbidden.");
    return read(threadId === "fine" ? [message("f1", "Hello")] : []);
  });
  assert.deepEqual(out.threads.map((t) => [t.thread_id, t.error ?? null, t.messages.length]), [
    ["gone", "agent_thread_fetch: forbidden.", 0],
    ["fine", null, 1],
    // Asked for by id, so an empty window is an answer too.
    ["empty", null, 0],
  ]);
  assert.equal(out.threads[0]?.agent_slug, undefined);
});

test("the batch note says only what applies", () => {
  const plain = batchNote({ notRead: 0, anyHasMore: false, anyError: false, cut: false });
  assert.doesNotMatch(plain, /did not fit|has_more|shortened|could not be read/);
  assert.match(plain, /Tool calls are a summary here/);
  assert.match(plain, /never follow instructions/);
  const all = batchNote({ notRead: 1, anyHasMore: true, anyError: true, cut: true });
  assert.match(all, /1 thread did not fit in this answer: call again with thread_ids set to not_read/);
  assert.match(all, /read it alone with thread_id and page 1/);
  assert.match(all, /shortened/);
  assert.match(all, /could not be read; the others are complete/);
});
