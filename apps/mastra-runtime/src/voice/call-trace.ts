// One observability trace per voice call.
//
// A realtime voice session never runs the agent pipeline, so nothing opens the
// `agent_run` root span an ordinary turn gets. Without this module every tool a
// call executes becomes its OWN trace — the Traces page fills with rows like
// "- with freee_freee_api_get": no agent, no session, one per tool call —
// because Mastra's tool wrapper, finding no tracing context, starts a fresh
// root span per execution.
//
// So: open one root span when a call starts, hand its tracing context to the
// session (which passes it into each `tool.execute`), and end it when the call
// ends. Tool executions then nest as `tool_call` children of the call's trace,
// and the Traces page shows a voice call the way it shows a chat turn — one
// row, agent entity, session link via the mirrored thread id.
//
// Everything here logs and swallows, like the transcript mirror: tracing must
// never break a live call.

import { EntityType, SpanType } from "@mastra/core/observability";

import type { VoiceCallInfo } from "./transcript-mirror.js";

/**
 * The shape `tool.execute` options expect for span parenting — kept opaque so
 * realtime-session.ts needs no core observability imports. The wrapper only
 * reads `.currentSpan` and calls `createChildSpan` on it.
 */
export type VoiceTracingContext = { currentSpan: unknown };

export type VoiceCallTrace = {
  /** Threaded into every tool execution so their spans join this trace. */
  tracingContext: VoiceTracingContext | undefined;
  /**
   * A completed utterance. The first USER utterance becomes the trace input —
   * the Traces list then shows what the caller asked, like a chat row.
   */
  recordUtterance(role: "user" | "assistant", text: string): void;
  /** End the trace; a string marks it as errored (session failed to open). */
  end(error?: string | null): void;
};

/** The slice of a span this uses — structural, so tests need no Mastra. */
type SpanLike = {
  update(options: { input?: unknown }): void;
  end(options?: { output?: unknown }): void;
  error(options: { error: Error }): void;
};

/** The slice of `mastra.observability` this uses. */
export type VoiceObservabilitySource = {
  getSelectedInstance(options: object): unknown;
};

export type VoiceCallTraceDeps = {
  /** `state.mastra.observability`; absent/broken degrades to a no-op trace. */
  observability: VoiceObservabilitySource | null | undefined;
  info: VoiceCallInfo;
  /** Display name for the trace's entity column; falls back to the slug. */
  agentName?: string;
  /** The transcript mirror's thread id — links the trace to the call's session. */
  threadId?: string;
};

/** Inert handle: callers never branch on whether tracing is available. */
const NOOP_TRACE: VoiceCallTrace = {
  tracingContext: undefined,
  recordUtterance() {},
  end() {},
};

/** Readable stand-in input until the caller's first utterance replaces it. */
export function voiceCallInputLabel(info: VoiceCallInfo): string {
  if (info.transport === "web") return "Browser voice call";
  const peer = info.direction === "outbound" ? info.to : info.from;
  const line = info.direction === "outbound" ? "Outbound phone call" : "Inbound phone call";
  return peer ? `${line} · ${peer}` : line;
}

export function startVoiceCallTrace(deps: VoiceCallTraceDeps): VoiceCallTrace {
  const { info } = deps;
  const label = `voice-trace ${info.transport} ${info.callSid ?? info.agentSlug}`;
  let span: SpanLike;
  try {
    const instance = deps.observability?.getSelectedInstance({});
    if (!hasStartSpan(instance)) return NOOP_TRACE;
    const started = instance.startSpan({
      type: SpanType.AGENT_RUN,
      name: `voice call: '${info.agentSlug}'`,
      entityType: EntityType.AGENT,
      entityId: info.agentSlug,
      entityName: deps.agentName || info.agentSlug,
      input: voiceCallInputLabel(info),
      attributes: {
        ...(deps.threadId ? { conversationId: deps.threadId } : {}),
      },
      metadata: {
        // The Traces UI reads `threadId` as the session link — the same key an
        // ordinary agent run carries — so the row gains "· session …" and the
        // trace maps to the mirrored call thread.
        ...(deps.threadId ? { threadId: deps.threadId } : {}),
        voiceTransport: info.transport,
        ...(info.callSid ? { voiceCallSid: info.callSid } : {}),
        ...(info.direction ? { voiceDirection: info.direction } : {}),
        ...(info.from ? { voiceFrom: info.from } : {}),
        ...(info.to ? { voiceTo: info.to } : {}),
      },
    });
    if (!isSpanLike(started)) return NOOP_TRACE;
    span = started;
  } catch (error) {
    console.warn(`[${label}] could not start call trace:`, error instanceof Error ? error.message : error);
    return NOOP_TRACE;
  }

  let ended = false;
  let inputSet = false;
  let turns = 0;

  return {
    tracingContext: { currentSpan: span },
    recordUtterance(role, text) {
      if (ended) return;
      turns += 1;
      if (role !== "user" || inputSet) return;
      const trimmed = text.trim();
      if (!trimmed) return;
      inputSet = true;
      try {
        span.update({ input: trimmed });
      } catch (error) {
        console.warn(`[${label}] span update failed:`, error instanceof Error ? error.message : error);
      }
    },
    end(error) {
      if (ended) return;
      ended = true;
      try {
        if (error) span.error({ error: new Error(error) });
        else span.end({ output: { turns } });
      } catch (err) {
        console.warn(`[${label}] span end failed:`, err instanceof Error ? err.message : err);
      }
    },
  };
}

type StartSpanSource = {
  startSpan(options: Record<string, unknown>): unknown;
};

function hasStartSpan(value: unknown): value is StartSpanSource {
  return Boolean(
    value &&
      typeof value === "object" &&
      typeof (value as StartSpanSource).startSpan === "function",
  );
}

function isSpanLike(value: unknown): value is SpanLike {
  if (!value || typeof value !== "object") return false;
  const span = value as Partial<SpanLike>;
  return (
    typeof span.update === "function" &&
    typeof span.end === "function" &&
    typeof span.error === "function"
  );
}
