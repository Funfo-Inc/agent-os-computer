import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

import type { TraceSpan } from "./trace-normalize";

const require = createRequire(import.meta.url);
const guard = require.resolve("server-only");
require.cache[guard] = { id: guard, filename: guard, loaded: true, exports: {}, children: [], paths: [] } as unknown as NodeModule;

const OWN = "11111111-1111-4111-8111-111111111111";
const SHARED = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";

test("trace content requires a readable conversation, including for admins", async () => {
  const { scopeTraceSpans } = await import("./trace-access");
  const spans: TraceSpan[] = [
    { traceId: "mine", threadId: OWN, input: "my prompt" },
    { traceId: "shared", threadId: SHARED, input: "shared prompt" },
    { traceId: "private", threadId: OTHER, input: "private prompt" },
    { traceId: "unattributed", input: { threadId: OWN, text: "injected identifier" } },
  ];
  for (const role of ["owner", "admin", "member"] as const) {
    const result = await scopeTraceSpans(spans, { tenantId: "tenant", userId: "alice", role }, async (id) => id !== OTHER);
    // Every trace stays listed; only the readable ones keep their content.
    assert.deepEqual(result.map((s) => [s.traceId, s.input ?? null, s.private === true]), [
      ["mine", "my prompt", false],
      ["shared", "shared prompt", false],
      ["private", null, true],
      ["unattributed", null, true],
    ]);
  }
});

test("trace detail inherits a verified root and redacts mixed or orphan trees", async () => {
  const { scopeTraceSpans } = await import("./trace-access");
  const spans: TraceSpan[] = [
    { traceId: "readable", spanId: "root", metadata: { threadId: OWN } },
    { traceId: "readable", parentSpanId: "root", output: "tool result" },
    { traceId: "mixed", threadId: OWN },
    { traceId: "mixed", parentSpanId: "root", threadId: OTHER, output: "other result" },
    { traceId: "orphan", parentSpanId: "absent", threadId: OWN, output: "orphan result" },
    { traceId: "conflict", threadId: OWN, metadata: { sessionId: OTHER }, input: "conflict prompt" },
  ];
  const result = await scopeTraceSpans(spans, { tenantId: "tenant", userId: "alice" }, async (id) => id === OWN);
  assert.deepEqual(result.slice(0, 2), spans.slice(0, 2));
  for (const span of result.slice(2)) {
    assert.equal(span.private, true, span.traceId);
    assert.equal(span.input, undefined, span.traceId);
    assert.equal(span.output, undefined, span.traceId);
  }
});

test("a redacted span keeps who, what ran and its cost, and drops content", async () => {
  const { redactTraceSpan } = await import("./trace-access");
  const span = redactTraceSpan({
    traceId: "t",
    spanId: "s",
    name: "agent run: 'leader'",
    entityName: "Leader",
    status: "error",
    startedAt: "2026-10-23T00:00:00Z",
    input: [{ role: "user", content: "secret question" }],
    output: { text: "secret answer" },
    error: { id: "TOOL_EXECUTION_FAILED", category: "USER", message: "quote of secret file" },
    attributes: {
      model: "gpt-6",
      usage: { inputTokens: 120, outputTokens: 30 },
      toolId: "web_search",
      instructions: "private system prompt",
      availableTools: ["secret_tool"],
    },
    metadata: { threadId: OTHER, resourceId: "bob", note: "free text" },
    requestContext: { userId: "bob", draft: "unsent text" },
  });
  assert.deepEqual(span, {
    traceId: "t",
    spanId: "s",
    name: "agent run: 'leader'",
    entityName: "Leader",
    status: "error",
    startedAt: "2026-10-23T00:00:00Z",
    input: undefined,
    output: undefined,
    error: { id: "TOOL_EXECUTION_FAILED", category: "USER" },
    attributes: { model: "gpt-6", usage: { inputTokens: 120, outputTokens: 30 }, toolId: "web_search" },
    metadata: { threadId: OTHER, resourceId: "bob" },
    requestContext: { userId: "bob" },
    runtimeContext: undefined,
    private: true,
  });
});

test("trace authorization failures propagate instead of allowing content", async () => {
  const { scopeTraceSpans } = await import("./trace-access");
  await assert.rejects(scopeTraceSpans([{ traceId: "t", threadId: OWN }], { tenantId: "tenant", userId: "alice" }, async () => { throw new Error("database unavailable"); }));
});

test("internal thread IDs never reach session authorization or break the trace page", async () => {
  const { scopeTraceSpans } = await import("./trace-access");
  const internalIds = [`agent-run-${OWN}`, `eval-${OWN}`, "not-a-session"];
  const calls: string[] = [];
  const spans: TraceSpan[] = [
    { traceId: "chat", threadId: OWN, input: "readable prompt" },
    ...internalIds.map((threadId) => ({ traceId: threadId, threadId, input: "internal prompt" })),
  ];
  const result = await scopeTraceSpans(spans, { tenantId: "tenant", userId: "alice", role: "owner" }, async (id) => {
    calls.push(id);
    assert.equal(id, OWN, "chat_sessions.id cannot accept an internal thread ID");
    return true;
  });
  assert.deepEqual(calls, [OWN]);
  assert.equal(result.length, spans.length, "all rows stay in the list");
  assert.deepEqual(result[0], spans[0]);
  for (const span of result.slice(1)) {
    assert.equal(span.private, true);
    assert.equal(span.input, undefined);
  }
});

test("an internal root or child cannot borrow access from a valid conversation ID", async () => {
  const { scopeTraceSpans } = await import("./trace-access");
  const internal = `agent-run-${OWN}`;
  const spans: TraceSpan[] = [
    { traceId: "mixed-root", threadId: internal, metadata: { sessionId: OWN }, input: "private root" },
    { traceId: "mixed-child", spanId: "root", threadId: OWN, input: "private root" },
    { traceId: "mixed-child", parentSpanId: "root", requestContext: { threadId: internal }, output: "private child" },
  ];
  const calls: string[] = [];
  const result = await scopeTraceSpans(spans, { tenantId: "tenant", userId: "alice" }, async (id) => {
    calls.push(id);
    return true;
  });
  assert.deepEqual(calls, [OWN], "valid IDs are checked once; internal IDs fail closed without a lookup");
  for (const span of result) {
    assert.equal(span.private, true);
    assert.equal(span.input, undefined);
    assert.equal(span.output, undefined);
  }
});
