import assert from "node:assert/strict";
import { test } from "node:test";

import { startVoiceCallTrace, voiceCallInputLabel } from "./call-trace";
import type { VoiceCallInfo } from "./transcript-mirror";

// The trace is what keeps a call's tool executions in ONE trace row instead of
// one root trace per tool call. These tests pin the span's identity fields
// (agent entity + thread link, what the Traces UI groups and labels by), the
// first-utterance-becomes-input rule, the end-once discipline, and that a
// missing or broken observability stack degrades to a no-op rather than
// touching the call.

type StartedSpan = {
  options: Record<string, unknown>;
  updates: Array<Record<string, unknown>>;
  ends: Array<Record<string, unknown> | undefined>;
  errors: Array<{ error: Error }>;
};

function fakeObservability(overrides?: { startSpan?: () => never }) {
  const spans: StartedSpan[] = [];
  const instance = {
    startSpan:
      overrides?.startSpan ??
      ((options: Record<string, unknown>) => {
        const span: StartedSpan = { options, updates: [], ends: [], errors: [] };
        spans.push(span);
        return {
          update: (o: Record<string, unknown>) => span.updates.push(o),
          end: (o?: Record<string, unknown>) => span.ends.push(o),
          error: (o: { error: Error }) => span.errors.push(o),
        };
      }),
  };
  const observability = { getSelectedInstance: () => instance };
  return { observability, spans };
}

const PHONE_INBOUND: VoiceCallInfo = {
  agentSlug: "reception",
  transport: "phone",
  callSid: "CA123",
  direction: "inbound",
  from: "+15550001111",
  to: "+15550002222",
};

test("opens an agent_run root span carrying the agent entity and thread link", () => {
  const { observability, spans } = fakeObservability();
  const trace = startVoiceCallTrace({
    observability,
    info: PHONE_INBOUND,
    agentName: "Reception Desk",
    threadId: "thread-1",
  });

  assert.equal(spans.length, 1);
  const options = spans[0]!.options;
  assert.equal(options.type, "agent_run");
  assert.equal(options.name, "voice call: 'reception'");
  assert.equal(options.entityType, "agent");
  assert.equal(options.entityId, "reception");
  assert.equal(options.entityName, "Reception Desk");
  // threadId is how the Traces UI resolves the session link — same key an
  // ordinary agent run carries.
  assert.deepEqual(options.metadata, {
    threadId: "thread-1",
    voiceTransport: "phone",
    voiceCallSid: "CA123",
    voiceDirection: "inbound",
    voiceFrom: "+15550001111",
    voiceTo: "+15550002222",
  });
  assert.deepEqual(options.attributes, { conversationId: "thread-1" });
  // The tool bridge needs a real span to parent tool_call children under.
  assert.ok(trace.tracingContext?.currentSpan);
});

test("the first USER utterance becomes the trace input; later ones don't", () => {
  const { observability, spans } = fakeObservability();
  const trace = startVoiceCallTrace({ observability, info: PHONE_INBOUND });

  trace.recordUtterance("assistant", "Hello, how can I help?");
  trace.recordUtterance("user", "I'm calling about my order.");
  trace.recordUtterance("user", "It hasn't arrived.");

  assert.deepEqual(spans[0]!.updates, [{ input: "I'm calling about my order." }]);
});

test("end() closes the span once with the turn count; a second end is a no-op", () => {
  const { observability, spans } = fakeObservability();
  const trace = startVoiceCallTrace({ observability, info: PHONE_INBOUND });

  trace.recordUtterance("user", "hi");
  trace.recordUtterance("assistant", "hello");
  trace.end();
  trace.end();

  assert.equal(spans[0]!.ends.length, 1);
  assert.deepEqual(spans[0]!.ends[0], { output: { turns: 2 } });
  assert.equal(spans[0]!.errors.length, 0);
});

test("end(error) marks the span errored instead of ending it cleanly", () => {
  const { observability, spans } = fakeObservability();
  const trace = startVoiceCallTrace({ observability, info: PHONE_INBOUND });

  trace.end("realtime socket failed to open: 401");

  assert.equal(spans[0]!.ends.length, 0);
  assert.equal(spans[0]!.errors.length, 1);
  assert.match(spans[0]!.errors[0]!.error.message, /401/);
});

test("no observability configured degrades to an inert trace", () => {
  const trace = startVoiceCallTrace({ observability: undefined, info: PHONE_INBOUND });
  assert.equal(trace.tracingContext, undefined);
  // Must not throw — tracing can never break a live call.
  trace.recordUtterance("user", "hi");
  trace.end();
});

test("a broken observability stack degrades to an inert trace", () => {
  const { observability } = fakeObservability({
    startSpan: () => {
      throw new Error("exporter exploded");
    },
  });
  const trace = startVoiceCallTrace({ observability, info: PHONE_INBOUND });
  assert.equal(trace.tracingContext, undefined);
  trace.end();
});

test("input labels describe the call until someone speaks", () => {
  assert.equal(voiceCallInputLabel(PHONE_INBOUND), "Inbound phone call · +15550001111");
  assert.equal(
    voiceCallInputLabel({ agentSlug: "a", transport: "phone", direction: "outbound", to: "+1999" }),
    "Outbound phone call · +1999",
  );
  assert.equal(voiceCallInputLabel({ agentSlug: "a", transport: "web" }), "Browser voice call");
});
