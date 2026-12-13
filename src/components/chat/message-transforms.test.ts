import assert from "node:assert/strict";
import { test } from "node:test";

import {
  assistantErrorPayloadFromProse,
  messageCreatedAt,
  assistantMessageInLiveTurn,
  assistantMessageShowsWorkingCursor,
  assistantProseIntroducesAskUser,
  AGENT_OS_STOPPED_RUN_MARKER,
  AGENT_OS_QUEUED_RUN_MARKER,
  composeAssistantErrorBody,
  composeReasoningBody,
  composeSendErrorBody,
  dedupeConversationMessages,
  healStaleRunningToolCalls,
  isRawErrorEnvelope,
  latestActivityToolCallId,
  MISSING_MODEL_KEY_REASON,
  parseAssistantErrorBody,
  runRetryPlan,
  toCopilotMessages,
} from "./message-transforms";
import type { ChatMessage } from "@/components/shell/types";

// `toCopilotMessages` emits a tool call as an empty-content assistant shell
// carrying `toolCalls`, immediately followed by a `role: "tool"` result row.
// Prose (progress notes, the final answer, a reasoning-only step) is its own
// assistant message. Failed tool cards stay expanded only while they are the
// newest activity, so this scan decides when they fold back into a row.
function toolCall(id: string) {
  return [
    {
      id: `${id}:assistant`,
      role: "assistant",
      content: "",
      toolCalls: [
        { id, type: "function", function: { name: "execute_command", arguments: "{}" } },
      ],
    },
    { id: `${id}:tool`, role: "tool", toolCallId: id, content: "{}" },
  ];
}

function prose(id: string, content: string) {
  return { id, role: "assistant", content };
}

test("only the live prose tail takes over the list's working cue", () => {
  const answer = prose("answer", "The result is ready.");
  assert.equal(assistantMessageShowsWorkingCursor(answer, [answer], true), true);
  assert.equal(assistantMessageShowsWorkingCursor(answer, [answer], false), false);
  assert.equal(assistantMessageShowsWorkingCursor(answer, [answer, ...toolCall("read")], true), false);
  for (const tail of [
    ...toolCall("read"),
    { id: "user", role: "user", content: "Hello" },
    prose("empty", ""),
    prose("thinking", composeReasoningBody({ text: "Checking", active: true }, "")),
    prose("stopped", AGENT_OS_STOPPED_RUN_MARKER),
    prose("queued", AGENT_OS_QUEUED_RUN_MARKER),
    prose("approval", "Approval approved."),
    prose("error", composeAssistantErrorBody({ reason: "Disconnected" })),
  ]) {
    assert.equal(assistantMessageShowsWorkingCursor(tail, [answer, tail], true), false, tail.id);
  }
  // Prose that quotes an error is still the agent's prose.
  const quoting = prose("quoting", "I checked the records and found three stores.\n\nError: The connection failed.");
  assert.equal(assistantMessageShowsWorkingCursor(quoting, [answer, quoting], true), true);
  const withReasoning = prose("reasoned", composeReasoningBody({ text: "Checked", active: false }, "Here is the answer."));
  assert.equal(assistantMessageShowsWorkingCursor(withReasoning, [withReasoning], true), true);
});

test("the last tool call is the latest activity while nothing follows it", () => {
  assert.equal(
    latestActivityToolCallId([
      { id: "u1", role: "user", content: "check the base" },
      ...toolCall("call_a"),
    ]),
    "call_a",
  );
});

test("a later tool call supersedes an earlier one", () => {
  assert.equal(
    latestActivityToolCallId([...toolCall("call_a"), ...toolCall("call_b")]),
    "call_b",
  );
});

test("prose after a tool call means no tool call is the latest activity", () => {
  assert.equal(
    latestActivityToolCallId([
      ...toolCall("call_a"),
      prose("m2", "The working folder was missing, so nothing ran."),
    ]),
    null,
  );
  // A user message is content too — the agent's turn is over.
  assert.equal(
    latestActivityToolCallId([
      ...toolCall("call_a"),
      { id: "u2", role: "user", content: "try again" },
    ]),
    null,
  );
});

test("empty assistant shells and tool results are not activity", () => {
  // A blank streaming placeholder bubble must not collapse a fresh failure.
  assert.equal(
    latestActivityToolCallId([...toolCall("call_a"), prose("m2", "   ")]),
    "call_a",
  );
});

test("multi-part user content counts as content", () => {
  assert.equal(
    latestActivityToolCallId([
      ...toolCall("call_a"),
      { id: "u2", role: "user", content: [{ type: "text", text: "again" }] },
    ]),
    null,
  );
});

test("an empty transcript has no latest tool call", () => {
  assert.equal(latestActivityToolCallId([]), null);
});

// The prose the agent writes directly before calling `ask_user` is the
// question's substance (option rationale, tables) — the renderer exempts it
// from the one-line progress-note clamp, so this predicate must recognize it
// even when a closing line after the call makes it technically mid-turn.
function namedToolCall(id: string, name: string) {
  return [
    {
      id: `${id}:assistant`,
      role: "assistant",
      content: "",
      toolCalls: [{ id, type: "function", function: { name, arguments: "{}" } }],
    },
    { id: `${id}:tool`, role: "tool", toolCallId: id, content: "{}" },
  ];
}

test("prose directly before an ask_user call introduces it", () => {
  const lead = prose("m1", "I recommend adding seven optional audit fields: …");
  const transcript = [lead, ...namedToolCall("call_ask", "ask_user")];
  assert.equal(assistantProseIntroducesAskUser(lead, transcript), true);
});

test("a closing line after the ask_user call keeps the lead-in exempt", () => {
  const lead = prose("m1", "I recommend adding seven optional audit fields: …");
  const closing = prose("m2", "Please confirm the recommended schema.");
  const transcript = [lead, ...namedToolCall("call_ask", "ask_user"), closing];
  assert.equal(assistantProseIntroducesAskUser(lead, transcript), true);
  // The closing line itself follows the call — it introduces nothing.
  assert.equal(assistantProseIntroducesAskUser(closing, transcript), false);
});

test("prose before a different tool keeps the clamp", () => {
  const lead = prose("m1", "Reading the field contract next.");
  const transcript = [
    lead,
    ...namedToolCall("call_read", "execute_command"),
    ...namedToolCall("call_ask", "ask_user"),
  ];
  assert.equal(assistantProseIntroducesAskUser(lead, transcript), false);
});

test("only the chunk adjacent to the call is the lead-in", () => {
  const early = prose("m1", "Your confirmation resolves the retained-cash meaning.");
  const lead = prose("m2", "The field contract supports JPY number fields.");
  const transcript = [early, lead, ...namedToolCall("call_ask", "ask_user")];
  assert.equal(assistantProseIntroducesAskUser(early, transcript), false);
  assert.equal(assistantProseIntroducesAskUser(lead, transcript), true);
});

test("a user message ends the scan before a later ask_user", () => {
  const lead = prose("m1", "Which schema should I create?");
  const transcript = [
    lead,
    { id: "u1", role: "user", content: "the minimal one" },
    ...namedToolCall("call_ask", "ask_user"),
  ];
  assert.equal(assistantProseIntroducesAskUser(lead, transcript), false);
});

test("blank streaming placeholders between prose and the call are skipped", () => {
  const lead = prose("m1", "I recommend adding seven optional audit fields: …");
  const transcript = [lead, prose("m2", "   "), ...namedToolCall("call_ask", "ask_user")];
  assert.equal(assistantProseIntroducesAskUser(lead, transcript), true);
});

// Provider-origin errors carry a "switch models" hint. Both fixtures are the
// verbatim error bodies OpenAI's backend returned on 2026-07-29 while it
// rejected every gpt-5.6-sol request (gpt-5.5/terra worked) — the raw text
// read as if Agent OS were down and offered no way forward.
test("provider overload errors are attributed to the provider with a model hint", () => {
  const overloaded =
    '{"type":"error","sequence_number":2,"error":{"type":"service_unavailable_error","code":"server_is_overloaded","message":"Our servers are currently overloaded. Please try again later.","param":null}}';
  const payload = assistantErrorPayloadFromProse(overloaded);
  assert.ok(payload);
  assert.equal(payload.reason, "The model provider is overloaded right now.");
  assert.ok(payload.hint, "overload carries the switch-model hint");

  const bareProse = "Our servers are currently overloaded. Please try again later.";
  const prosePayload = assistantErrorPayloadFromProse(bareProse);
  assert.ok(prosePayload);
  assert.equal(prosePayload.reason, "The model provider is overloaded right now.");
});

// Seen 2026-11-24 in a Mac app opened as a new person who chose "Set up
// later": the first message showed the model library's own text about an
// environment variable.
test("a missing model key reads as no model yet, without the raw text", () => {
  const payload = assistantErrorPayloadFromProse(
    "Could not find API key process.env.OPENAI_API_KEY for model id openai/gpt-6.1-sol",
  );
  assert.ok(payload);
  assert.equal(payload.reason, MISSING_MODEL_KEY_REASON);
  assert.equal(payload.detail, undefined, "the environment variable's name is left out");
  assert.ok(payload.hint, "it says where a model is connected");
  // After a model is connected, the same message can be sent again.
  const messages = [
    { id: "u1", role: "human", body: "hello" },
    { id: "e1", role: "agent", status: "error", body: composeAssistantErrorBody(payload) },
  ] as unknown as ChatMessage[];
  assert.equal(runRetryPlan(messages, "e1")?.kind, "retry");
});

test("OpenAI's generic server_error (request-ID prose) gets the provider hint", () => {
  const serverError =
    "An error occurred while processing your request. You can retry your request, or contact us through our help center at help.openai.com if the error persists. Please include the request ID 75cfb65f-4357-40b1-909f-46093c47d5af in your message.";
  const payload = assistantErrorPayloadFromProse(serverError);
  assert.ok(payload);
  assert.equal(payload.reason, "The model provider returned an error.");
  assert.ok(payload.hint);
});

test("non-provider errors carry no hint", () => {
  const payload = assistantErrorPayloadFromProse(
    "Error: something exploded in a tool",
  );
  assert.ok(payload);
  assert.equal(payload.reason, "Something went wrong");
  assert.equal(payload.hint, undefined);
});

// A reply only turns into an error card when the run said it failed, or when
// the whole reply is a raw error envelope. The first fixture is the freee
// agent's reply on a customer's agent computer (2026-11-08) about freee's own 429: it
// showed as "The model is busy" and hid what the agent had to say.
const FREEE_429_REPLY = `再接続を試しましたが、引き続き**「Too many requests（HTTP 429）」**が返され、復旧できませんでした。今回は追加登録を行っていません。

前回の**82件が登録成功確認済み、残り86件が未完了**の状態です。しばらく時間を置いてから、もう一度「再接続して続けて」とお知らせください。`;

function replyContent(body: string, status?: ChatMessage["status"]): string {
  const [reply] = toCopilotMessages(
    [{ id: "a1", author: "freee", role: "agent", time: "", body, ...(status ? { status } : {}) }],
    { showApprovalCard: false, lastSystemIdx: -1 },
  );
  return String(reply.content);
}

test("a reply that mentions a tool's rate limit stays the reply", () => {
  assert.equal(replyContent(FREEE_429_REPLY), FREEE_429_REPLY);
});

test("a reply whose last paragraph quotes an error stays the reply", () => {
  const body =
    "Registered 82 of the 168 entries; the rest wait for freee.\n\nError: freee returned 401 for the remaining batch.";
  assert.equal(replyContent(body), body);
  const quota = "I checked the export job for you.\n\nquota exhausted on the Gemini side, so the summary is partial.";
  assert.equal(replyContent(quota), quota);
});

test("a turn the run marked failed still gets the plain error card", () => {
  const card = parseAssistantErrorBody(replyContent("429 Too Many Requests: rate limit exceeded", "error"));
  assert.ok(card);
  assert.equal(card.reason, "The model is busy. Try again in a moment.");
  assert.ok(card.hint);

  const unknown = parseAssistantErrorBody(replyContent("socketpair closed unexpectedly", "error"));
  assert.ok(unknown);
  assert.equal(unknown.reason, "Something went wrong");
  assert.equal(unknown.detail, "socketpair closed unexpectedly");
});

test("a reply that is only a raw provider error envelope becomes the error card", () => {
  const envelope =
    '{"type":"error","sequence_number":2,"error":{"type":"service_unavailable_error","code":"server_is_overloaded","message":"Our servers are currently overloaded. Please try again later.","param":null}}';
  const card = parseAssistantErrorBody(replyContent(envelope));
  assert.ok(card);
  assert.equal(card.reason, "The model provider is overloaded right now.");
});

// The retry button on a failed run's card: "Try again" re-sends the message
// when nothing ran, "Continue" when tools had already run (sending the request
// again could repeat their work), nothing when a retry can't help.
const sentRow = (id: string, body: string, attachments?: ChatMessage["attachments"]): ChatMessage => ({
  id, author: "You", role: "human", time: "", body, ...(attachments ? { attachments } : {}),
});
const toolRow = (id: string): ChatMessage => ({
  id: `row-${id}`, author: "A", role: "agent", time: "", body: "",
  toolCall: { toolCallId: id, name: "freee_api_post", status: "ok" },
});
const failedRow = (id: string, body: string, role: ChatMessage["role"] = "agent"): ChatMessage => ({
  id, author: "A", role, time: "", body, status: "error",
});

test("a run that failed before doing anything offers to send the message again", () => {
  const plan = runRetryPlan([sentRow("u1", "続けて登録してください"), failedRow("e1", "429 Too Many Requests: rate limit exceeded")], "e1");
  assert.deepEqual(plan, { kind: "retry", content: "続けて登録してください", attachments: [] });
});

test("a run whose tools already ran offers to continue instead", () => {
  const live = composeAssistantErrorBody({ reason: "The model provider is overloaded right now." });
  assert.deepEqual(runRetryPlan([sentRow("u1", "Register all entries"), toolRow("t1"), failedRow("e1", live, "system")], "e1"), { kind: "continue" });
});

test("a run that failed after a steered message offers to continue, not to resend that message alone", () => {
  const steered: ChatMessage = { ...sentRow("s1", "use the Q3 numbers"), steerId: "s1" };
  const plan = runRetryPlan(
    [sentRow("u1", "Write the report"), agentText("a1", "Starting."), steered, failedRow("e1", "Overloaded")],
    "e1",
  );
  assert.deepEqual(plan, { kind: "continue" });
});

test("only the latest turn's retryable run failure gets a button", () => {
  const earlier = [sentRow("u1", "first"), failedRow("e1", "Overloaded"), sentRow("u2", "second"), agentText("a2", "Done.")];
  assert.equal(runRetryPlan(earlier, "e1"), null);
  assert.equal(runRetryPlan([sentRow("u1", "x"), failedRow("e1", "This model's maximum context length is 400000 tokens.")], "e1"), null);
  assert.equal(runRetryPlan([sentRow("u1", "x"), failedRow("e1", "does not represent a valid image")], "e1"), null);
  assert.equal(runRetryPlan([sentRow("u1", "x"), agentText("a1", FREEE_429_REPLY)], "a1"), null);
  assert.equal(runRetryPlan([sentRow("u1", "x"), failedRow("e1", composeSendErrorBody({ reason: "Network", canRetry: true }), "system")], "e1"), null);
  assert.equal(runRetryPlan([failedRow("e1", "Overloaded")], "e1"), null);
});

test("try again re-sends the files it can and drops the generated file footer", () => {
  const plan = runRetryPlan([
    sentRow(
      "u1",
      "Check this statement\n\nAttached files:\n- old.pdf (application/pdf)\nhttps://files.example/old.pdf",
      [{ driveObjectId: "drive-1", filename: "statement.pdf", mimeType: "application/pdf" }],
    ),
    failedRow("e1", "Our servers are currently overloaded."),
  ], "e1");
  assert.deepEqual(plan, {
    kind: "retry",
    content: "Check this statement",
    attachments: [{ driveObjectId: "drive-1", filename: "statement.pdf", mimeType: "application/pdf" }],
  });
});

test("isRawErrorEnvelope accepts only a whole error envelope", () => {
  assert.equal(isRawErrorEnvelope('{"error":{"message":"Overloaded","type":"overloaded_error"}}'), true);
  assert.equal(isRawErrorEnvelope('{"type":"response.failed","response":{}}'), true);
  assert.equal(isRawErrorEnvelope(FREEE_429_REPLY), false);
  assert.equal(isRawErrorEnvelope("Our servers are currently overloaded. Please try again later."), false);
  assert.equal(isRawErrorEnvelope('{"status":"ok","error":null}'), false);
  assert.equal(isRawErrorEnvelope('Result: {"error":"boom"}'), false);
  assert.equal(isRawErrorEnvelope("[1,2]"), false);
});

// `healStaleRunningToolCalls` runs on every render over the whole transcript,
// so it is a suffix scan rather than a per-row tail slice. These pin the
// behaviour that scan has to reproduce.
function runningTool(id: string): ChatMessage {
  return {
    id: `row-${id}`,
    author: "A",
    role: "agent",
    time: "10:00",
    body: "",
    toolCall: { toolCallId: id, name: "execute_command", status: "running" },
  };
}

function agentText(id: string, body: string, status?: ChatMessage["status"]): ChatMessage {
  return { id, author: "A", role: "agent", time: "10:00", body, ...(status ? { status } : {}) };
}

test("a running tool heals once the turn visibly moved on", () => {
  const healed = healStaleRunningToolCalls([
    runningTool("a"),
    agentText("t1", "moved on"),
  ]);
  assert.equal(healed[0].toolCall?.status, "ok");
});

test("a running tool stays running while anything after it is still streaming", () => {
  const healed = healStaleRunningToolCalls([
    runningTool("a"),
    agentText("t1", "still going", "streaming"),
  ]);
  assert.equal(healed[0].toolCall?.status, "running");
});

test("a running tool stays running when nothing follows it", () => {
  const healed = healStaleRunningToolCalls([agentText("t0", "before"), runningTool("a")]);
  assert.equal(healed[1].toolCall?.status, "running");
});

test("an approval-gated tool is never healed", () => {
  const approval: ChatMessage = {
    id: "ap",
    author: "A",
    role: "agent",
    time: "10:00",
    body: "",
    approval: { toolCallId: "a", name: "execute_command" },
  };
  const healed = healStaleRunningToolCalls([
    approval,
    runningTool("a"),
    agentText("t1", "moved on"),
  ]);
  assert.equal(healed[1].toolCall?.status, "running");
});

test("a later settled tool counts as the turn moving on", () => {
  const settled: ChatMessage = {
    id: "row-b",
    author: "A",
    role: "agent",
    time: "10:00",
    body: "",
    toolCall: { toolCallId: "b", name: "read_file", status: "ok" },
  };
  const healed = healStaleRunningToolCalls([runningTool("a"), settled]);
  assert.equal(healed[0].toolCall?.status, "ok");
});

test("healing is identity-stable so downstream serialization stays cached", () => {
  const rows = [runningTool("a"), agentText("t1", "moved on")];
  const first = healStaleRunningToolCalls(rows);
  const second = healStaleRunningToolCalls(rows);
  // Same row object, so the WeakMap-keyed JSON caches in toCopilotMessages
  // keep hitting instead of re-serializing the tool payload every render.
  assert.equal(first[0], second[0]);
  // Untouched rows are passed through by reference.
  assert.equal(first[1], rows[1]);
});

test("a transcript with no running tool is returned untouched", () => {
  const rows = [agentText("t0", "one"), agentText("t1", "two")];
  assert.equal(healStaleRunningToolCalls(rows), rows);
});

// One approval identity must render exactly one card: hydration paints the
// committed copy (`<uuid>:approval:<tcId>`) while a run-fold region repaints
// the same approval under its own id — pre-dedupe, both survived and the
// pending pair invited a double resolve.
function approvalRow(id: string, decision?: "approve" | "reject"): ChatMessage {
  return {
    id,
    author: "A",
    role: "agent",
    time: "10:00",
    body: "",
    approval: { approvalId: "ap-1", toolCallId: "tc-1", name: "bash", decision },
  };
}

test("duplicate approval cards collapse to the first copy", () => {
  const out = dedupeConversationMessages([
    approvalRow("uuid:approval:tc-1"),
    approvalRow("agent_reconnect_r1_approval_ap-1"),
  ]);
  assert.equal(out.filter((m) => m.approval).length, 1);
  assert.equal(out[0].id, "uuid:approval:tc-1");
});

test("a later resolved copy stamps its decision onto the surviving card", () => {
  const out = dedupeConversationMessages([
    approvalRow("uuid:approval:tc-1"),
    approvalRow("agent_reconnect_r1_approval_ap-1", "approve"),
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].approval?.decision, "approve");
});

test("a replayed pending copy cannot regress a decided card", () => {
  const out = dedupeConversationMessages([
    approvalRow("uuid:approval:tc-1", "reject"),
    approvalRow("agent_reconnect_r1_approval_ap-1"),
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].approval?.decision, "reject");
});

// The reply footer (copy + time) reads the reply's `createdAt` off the
// CopilotKit message and waits until the turn it belongs to has finished.
test("an agent reply carries its createdAt to the CopilotKit message", () => {
  const [reply] = toCopilotMessages(
    [{ id: "a1", author: "PM", role: "agent", time: "", body: "Done.", createdAt: "2026-10-27T11:19:00Z" }],
    { showApprovalCard: false, lastSystemIdx: -1 },
  );
  assert.equal(messageCreatedAt(reply), "2026-10-27T11:19:00Z");
});

// A person's message shows its time in the hover row under it, the same way.
test("a person's message carries its createdAt, with or without attachments", () => {
  const createdAt = "2026-12-03T13:59:00Z";
  const [plain, withFile] = toCopilotMessages(
    [
      { id: "u1", author: "You", role: "human", time: "", body: "hello", createdAt },
      {
        id: "u2", author: "You", role: "human", time: "", body: "see this", createdAt,
        attachments: [{ driveObjectId: "a", filename: "a.pdf", mimeType: "application/pdf" }],
      },
    ],
    { showApprovalCard: false, lastSystemIdx: -1 },
  );
  assert.equal(messageCreatedAt(plain), createdAt);
  assert.equal(messageCreatedAt(withFile), createdAt);
  const [unstored] = toCopilotMessages(
    [{ id: "u3", author: "You", role: "human", time: "", body: "hello" }],
    { showApprovalCard: false, lastSystemIdx: -1 },
  );
  assert.equal(messageCreatedAt(unstored), null);
});

test("an agent reply without a createdAt has no footer time", () => {
  const [reply] = toCopilotMessages(
    [{ id: "a1", author: "PM", role: "agent", time: "", body: "Done." }],
    { showApprovalCard: false, lastSystemIdx: -1 },
  );
  assert.equal(messageCreatedAt(reply), null);
  assert.equal(messageCreatedAt({ createdAt: "" }), null);
});

test("a reply is in the live turn only while running with no later user message", () => {
  const messages = [
    { id: "u1", role: "user", content: "hi" },
    { id: "a1", role: "assistant", content: "first" },
    { id: "u2", role: "user", content: "again" },
    { id: "a2", role: "assistant", content: "second" },
  ];
  assert.equal(assistantMessageInLiveTurn(messages[1], messages, true), false);
  assert.equal(assistantMessageInLiveTurn(messages[3], messages, true), true);
  assert.equal(assistantMessageInLiveTurn(messages[3], messages, false), false);
});
