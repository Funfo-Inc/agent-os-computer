// What a turn cost in tokens: every model call made while an Agent OS turn
// ran, reported to the control plane with the turn's `complete`
// (docs/client-api.md "Usage", agentos-turns.ts).
//
// **How a call finds its turn.** Mastra snapshots the run's request context
// onto the spans it opens for the run, and `agentosHandlers` puts the turn's
// id there (`AGENTOS_TURN_ID_KEY`). The first span of a trace that carries it
// ties the trace to the turn; every model call of that trace is the turn's.
//
// **Where the numbers come from.** Two signals on Mastra's observability bus:
//
//   1. The `model_inference` span of each call to a provider. When it ends it
//      carries that one call's usage, and the provider and model that
//      answered. This is the main source: one entry per call.
//   2. The token metrics (`mastra_model_total_input_tokens` and siblings).
//      Mastra emits them once per `model_generation` span, which is the whole
//      agent loop, summed over its calls. Counting them next to the calls
//      would count every token twice, so a loop's own metrics are dropped
//      whenever the turn has calls counted one by one. They are kept for what
//      has no spans of its own: a model call inside something Mastra does not
//      export (a memory processor's own agent), which Mastra rolls up as
//      metrics onto the nearest exported span. They are also the fallback for
//      a turn that sent no `model_inference` span at all.
//
// **No prices here.** This reports counts and the control plane prices them.
// A provider charges more for a call whose prompt is long, so each call is
// reported on its own, and a price changes without a new image.
//
// **What is missed.** A model call that ends after the turn has reported (a
// memory step that runs behind the reply), a call cut off by Stop (the
// provider never counts it for us), and a model a tool calls by itself
// (image generation, transcription): those are not agent model calls.

import type { MetricEvent, ObservabilityExporter, TracingEvent } from "@mastra/core/observability";

/** A scalar copy of the turn's id on the request context, for the span snapshot. */
export const AGENTOS_TURN_ID_KEY = "agentos_turn_id";

/** One model call, or several of one model folded together once a turn passes the cap. */
export type ModelCallUsage = {
  provider: string;
  model: string;
  /** Model calls this entry stands for. */
  calls: number;
  /** Every input token, cached ones included. */
  inputTokens: number;
  /** Input read from the provider's cache. */
  cachedInputTokens: number;
  /** Input written to the provider's cache. */
  cacheWriteTokens: number;
  /** Every output token, reasoning included. */
  outputTokens: number;
  reasoningTokens: number;
};

export type TurnUsageReport = { calls: ModelCallUsage[] };

type TokenField = "inputTokens" | "cachedInputTokens" | "cacheWriteTokens" | "outputTokens" | "reasoningTokens";

const FIELD_BY_METRIC: Record<string, TokenField> = {
  mastra_model_total_input_tokens: "inputTokens",
  mastra_model_total_output_tokens: "outputTokens",
  mastra_model_input_cache_read_tokens: "cachedInputTokens",
  mastra_model_input_cache_write_tokens: "cacheWriteTokens",
  mastra_model_output_reasoning_tokens: "reasoningTokens",
};

// Mastra's span types and event type, as strings: the integration test pins them.
const MODEL_GENERATION = "model_generation";
const MODEL_INFERENCE = "model_inference";
const SPAN_ENDED = "span_ended";

/** Calls kept one by one per turn. Past it, calls of one model are summed. */
export const MAX_CALLS_PER_TURN = 300;
/** Agent loops remembered per turn (their ids only). */
const MAX_LOOPS_PER_TURN = 10_000;
/** Turns remembered at once. A run that never reports (the lease sweep ends it) must not pile up. */
export const MAX_TRACKED_TURNS = 200;

const UNKNOWN = "unknown";

type CallBook = {
  /** By span id. */
  calls: Map<string, ModelCallUsage>;
  /** By provider and model: what did not fit in `calls`. */
  overflow: Map<string, ModelCallUsage>;
  /** The spans already counted in `overflow`. */
  overflowSpans: Set<string>;
};

type TurnEntry = {
  traces: Set<string>;
  /** Calls counted one by one, from their own spans. */
  spans: CallBook;
  /** Token metrics, by the span they were emitted on. */
  metrics: CallBook;
  /** The `model_generation` spans of the turn: metrics on these are a loop's own total. */
  loops: Set<string>;
};

function emptyBook(): CallBook {
  return { calls: new Map(), overflow: new Map(), overflowSpans: new Set() };
}

export type SpanLike = {
  id?: string;
  traceId?: string;
  parentSpanId?: string;
  type?: string;
  attributes?: unknown;
  requestContext?: unknown;
};

export type MetricLike = {
  name: string;
  value: number;
  traceId?: string;
  spanId?: string;
  costContext?: { provider?: string; model?: string };
};

function label(value: unknown): string {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 120) : UNKNOWN;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

function emptyCall(provider: string, model: string): ModelCallUsage {
  return {
    provider,
    model,
    calls: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
  };
}

/** The turn's id on a span's request-context snapshot, if it has one. */
export function turnIdOnSpan(span: { requestContext?: unknown } | null | undefined): string | null {
  const context = span?.requestContext;
  if (!context || typeof context !== "object") return null;
  const id = (context as Record<string, unknown>)[AGENTOS_TURN_ID_KEY];
  return typeof id === "string" && id ? id : null;
}

/** One call's usage as Mastra writes it on a model span (`attributes.usage`). */
function readSpanUsage(attributes: unknown): Record<TokenField, number> | null {
  const usage = (attributes as { usage?: unknown } | null | undefined)?.usage;
  if (!usage || typeof usage !== "object") return null;
  const u = usage as {
    inputTokens?: unknown;
    outputTokens?: unknown;
    inputDetails?: { cacheRead?: unknown; cacheWrite?: unknown } | null;
    outputDetails?: { reasoning?: unknown } | null;
  };
  const read = {
    inputTokens: count(u.inputTokens),
    cachedInputTokens: count(u.inputDetails?.cacheRead),
    cacheWriteTokens: count(u.inputDetails?.cacheWrite),
    outputTokens: count(u.outputTokens),
    reasoningTokens: count(u.outputDetails?.reasoning),
  };
  return read.inputTokens > 0 || read.outputTokens > 0 ? read : null;
}

export class TurnUsageLedger {
  readonly #byTrace = new Map<string, string>();
  readonly #turns = new Map<string, TurnEntry>();
  readonly #maxCalls: number;
  readonly #maxTurns: number;

  constructor(opts: { maxCallsPerTurn?: number; maxTurns?: number } = {}) {
    this.#maxCalls = opts.maxCallsPerTurn ?? MAX_CALLS_PER_TURN;
    this.#maxTurns = opts.maxTurns ?? MAX_TRACKED_TURNS;
  }

  /** A span of `traceId` belongs to `turnId`. */
  noteTrace(traceId: string | undefined, turnId: string | null): void {
    if (!traceId || !turnId || this.#byTrace.has(traceId)) return;
    let entry = this.#turns.get(turnId);
    if (!entry) {
      entry = { traces: new Set(), spans: emptyBook(), metrics: emptyBook(), loops: new Set() };
      this.#turns.set(turnId, entry);
      while (this.#turns.size > this.#maxTurns) {
        const oldest = this.#turns.keys().next().value;
        if (oldest === undefined) break;
        this.#forget(oldest);
      }
    }
    entry.traces.add(traceId);
    this.#byTrace.set(traceId, turnId);
  }

  /** A span started, changed or ended. */
  noteSpan(eventType: string, span: SpanLike): void {
    if (!span.traceId) return;
    this.noteTrace(span.traceId, turnIdOnSpan(span));
    const entry = this.#entry(span.traceId);
    if (!entry || !span.id) return;

    if (span.type === MODEL_GENERATION) {
      // Never capped below what a turn can hold: a loop missing from here
      // would have its total counted on top of its calls.
      if (entry.loops.size < MAX_LOOPS_PER_TURN) entry.loops.add(span.id);
      return;
    }
    if (span.type !== MODEL_INFERENCE || eventType !== SPAN_ENDED) return;
    const usage = readSpanUsage(span.attributes);
    if (!usage) return;
    const attributes = (span.attributes ?? {}) as { provider?: unknown; model?: unknown; responseModel?: unknown };
    const call = this.#call(
      entry.spans,
      span.id,
      label(attributes.provider),
      label(attributes.responseModel ?? attributes.model),
    );
    for (const field of Object.keys(usage) as TokenField[]) call[field] += usage[field];
  }

  noteMetric(metric: MetricLike): void {
    const field = FIELD_BY_METRIC[metric.name];
    if (!field || !metric.traceId) return;
    const entry = this.#entry(metric.traceId);
    if (!entry) return;
    const value = count(metric.value);
    if (value === 0) return;
    const call = this.#call(
      entry.metrics,
      metric.spanId,
      label(metric.costContext?.provider),
      label(metric.costContext?.model),
    );
    call[field] += value;
  }

  #entry(traceId: string): TurnEntry | undefined {
    const turnId = this.#byTrace.get(traceId);
    return turnId ? this.#turns.get(turnId) : undefined;
  }

  #call(book: CallBook, spanId: string | undefined, provider: string, model: string): ModelCallUsage {
    const known = spanId ? book.calls.get(spanId) : undefined;
    if (known) {
      // The labels of one call agree. One without them must not hide the ones that had them.
      if (known.provider === UNKNOWN) known.provider = provider;
      if (known.model === UNKNOWN) known.model = model;
      return known;
    }
    if (spanId && book.calls.size < this.#maxCalls) {
      const call = { ...emptyCall(provider, model), calls: 1 };
      book.calls.set(spanId, call);
      return call;
    }
    // Past the cap, or a metric with no span: summed per model. A span is
    // counted as one call however many times it is heard from.
    const key = `${provider}|${model}`;
    let folded = book.overflow.get(key);
    if (!folded) {
      folded = emptyCall(provider, model);
      book.overflow.set(key, folded);
    }
    const marker = `${key}|${spanId ?? ""}`;
    if (!book.overflowSpans.has(marker)) {
      book.overflowSpans.add(marker);
      folded.calls += 1;
    }
    return folded;
  }

  /** The turn's calls so far, forgetting the turn. Null when it made none. */
  take(turnId: string): TurnUsageReport | null {
    const entry = this.#turns.get(turnId);
    if (!entry) return null;
    this.#forget(turnId);
    const counted = (call: ModelCallUsage) => call.inputTokens > 0 || call.outputTokens > 0;
    const itemized = [...entry.spans.calls.values(), ...entry.spans.overflow.values()].filter(counted);
    // A loop's own total repeats its calls. What was summed past the cap can
    // no longer be told apart, so it is kept only when nothing was itemized.
    const fromMetrics =
      itemized.length > 0
        ? [...entry.metrics.calls].filter(([spanId]) => !entry.loops.has(spanId)).map(([, call]) => call)
        : [...entry.metrics.calls.values(), ...entry.metrics.overflow.values()];
    const calls = [...itemized, ...fromMetrics.filter(counted)].map((call) => ({ ...call }));
    return calls.length > 0 ? { calls } : null;
  }

  /** Turns being tracked (tests). */
  size(): number {
    return this.#turns.size;
  }

  #forget(turnId: string): void {
    const entry = this.#turns.get(turnId);
    if (!entry) return;
    for (const traceId of entry.traces) this.#byTrace.delete(traceId);
    this.#turns.delete(turnId);
  }
}

/** The agent computer's ledger. */
export const turnUsage = new TurnUsageLedger();

/**
 * Feeds the ledger from Mastra's observability bus. It stores nothing itself
 * (`DefaultExporter` does that), so `flush` and `shutdown` have nothing to do.
 */
export class TurnUsageExporter implements ObservabilityExporter {
  readonly name = "agent-os-turn-usage";
  readonly #ledger: TurnUsageLedger;

  constructor(ledger: TurnUsageLedger = turnUsage) {
    this.#ledger = ledger;
  }

  onTracingEvent(event: TracingEvent): void {
    const span = event.exportedSpan as SpanLike | undefined;
    if (span) this.#ledger.noteSpan(event.type, span);
  }

  onMetricEvent(event: MetricEvent): void {
    this.#ledger.noteMetric(event.metric);
  }

  async exportTracingEvent(event: TracingEvent): Promise<void> {
    this.onTracingEvent(event);
  }

  async flush(): Promise<void> {}

  async shutdown(): Promise<void> {}
}
