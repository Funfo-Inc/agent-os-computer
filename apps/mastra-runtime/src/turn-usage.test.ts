import assert from "node:assert/strict";
import { test } from "node:test";

import { TracingEventType, type MetricEvent, type TracingEvent } from "@mastra/core/observability";

import { TurnRegistry, TurnBinding } from "./agentos-turns.js";
import {
  AGENTOS_TURN_ID_KEY,
  TurnUsageExporter,
  TurnUsageLedger,
  turnIdOnSpan,
  type TurnUsageReport,
} from "./turn-usage.js";

const INPUT = "mastra_model_total_input_tokens";
const OUTPUT = "mastra_model_total_output_tokens";
const CACHE_READ = "mastra_model_input_cache_read_tokens";
const CACHE_WRITE = "mastra_model_input_cache_write_tokens";
const REASONING = "mastra_model_output_reasoning_tokens";

function metric(
  name: string,
  value: number,
  at: { traceId?: string; spanId?: string; provider?: string; model?: string },
) {
  return {
    name,
    value,
    traceId: at.traceId,
    spanId: at.spanId,
    costContext: at.provider || at.model ? { provider: at.provider, model: at.model } : undefined,
  };
}

test("a model call is counted for the turn its trace belongs to", () => {
  const ledger = new TurnUsageLedger();
  ledger.noteTrace("trace-1", "turn-1");
  const at = { traceId: "trace-1", spanId: "span-1", provider: "openai.responses", model: "gpt-6.1-sol" };
  ledger.noteMetric(metric(INPUT, 12_000, at));
  ledger.noteMetric(metric(CACHE_READ, 9_000, at));
  ledger.noteMetric(metric(OUTPUT, 400, at));
  ledger.noteMetric(metric(REASONING, 120, at));
  // Other metrics of the same span are not token counts.
  ledger.noteMetric(metric("mastra_model_duration_ms", 2_300, at));
  ledger.noteMetric(metric("mastra_model_input_text_tokens", 3_000, at));

  assert.deepEqual(ledger.take("turn-1"), {
    calls: [
      {
        provider: "openai.responses",
        model: "gpt-6.1-sol",
        calls: 1,
        inputTokens: 12_000,
        cachedInputTokens: 9_000,
        cacheWriteTokens: 0,
        outputTokens: 400,
        reasoningTokens: 120,
      },
    ],
  });
});

test("each model call stays its own entry, so a long prompt can be priced as one", () => {
  const ledger = new TurnUsageLedger();
  ledger.noteTrace("trace-1", "turn-1");
  ledger.noteMetric(metric(INPUT, 300_000, { traceId: "trace-1", spanId: "a", provider: "openai", model: "gpt-6-1-sol" }));
  ledger.noteMetric(metric(OUTPUT, 10, { traceId: "trace-1", spanId: "a", provider: "openai", model: "gpt-6-1-sol" }));
  ledger.noteMetric(metric(INPUT, 2_000, { traceId: "trace-1", spanId: "b", provider: "openai", model: "gpt-6-1-sol" }));
  ledger.noteMetric(metric(CACHE_WRITE, 500, { traceId: "trace-1", spanId: "b", provider: "openai", model: "gpt-6-1-sol" }));
  const report = ledger.take("turn-1");
  assert.equal(report?.calls.length, 2);
  assert.deepEqual(
    report?.calls.map((call) => [call.inputTokens, call.cacheWriteTokens, call.outputTokens]),
    [
      [300_000, 0, 10],
      [2_000, 500, 0],
    ],
  );
});

function inference(
  id: string,
  usage: { input: number; cacheRead?: number; cacheWrite?: number; output: number; reasoning?: number },
  at: { traceId?: string; provider?: string; model?: string; responseModel?: string } = {},
) {
  return {
    id,
    traceId: at.traceId ?? "trace-1",
    parentSpanId: `step-of-${id}`,
    type: "model_inference",
    attributes: {
      provider: at.provider ?? "openai.responses",
      model: at.model ?? "gpt-6.1-sol",
      ...(at.responseModel ? { responseModel: at.responseModel } : {}),
      usage: {
        inputTokens: usage.input,
        outputTokens: usage.output,
        inputDetails: { cacheRead: usage.cacheRead ?? 0, cacheWrite: usage.cacheWrite ?? 0 },
        outputDetails: { reasoning: usage.reasoning ?? 0 },
      },
    },
  };
}

test("each call to a provider is one entry, read from its own span", () => {
  const ledger = new TurnUsageLedger();
  ledger.noteSpan("span_started", { id: "root", traceId: "trace-1", type: "agent_run", requestContext: { [AGENTOS_TURN_ID_KEY]: "turn-1" } });
  // A span that has not ended carries no usage yet.
  ledger.noteSpan("span_started", { ...inference("a", { input: 1, output: 1 }), attributes: { provider: "openai.responses", model: "gpt-6.1-sol" } });
  ledger.noteSpan("span_ended", inference("a", { input: 300_000, cacheRead: 250_000, output: 40 }));
  ledger.noteSpan("span_ended", inference("b", { input: 2_000, cacheWrite: 500, output: 90, reasoning: 30 }, { responseModel: "gpt-6.1-sol-2026-09-30" }));
  assert.deepEqual(ledger.take("turn-1"), {
    calls: [
      {
        provider: "openai.responses",
        model: "gpt-6.1-sol",
        calls: 1,
        inputTokens: 300_000,
        cachedInputTokens: 250_000,
        cacheWriteTokens: 0,
        outputTokens: 40,
        reasoningTokens: 0,
      },
      {
        provider: "openai.responses",
        // The model that answered, when the provider names it.
        model: "gpt-6.1-sol-2026-09-30",
        calls: 1,
        inputTokens: 2_000,
        cachedInputTokens: 0,
        cacheWriteTokens: 500,
        outputTokens: 90,
        reasoningTokens: 30,
      },
    ],
  });
});

test("a loop's own total is not counted on top of its calls", () => {
  const ledger = new TurnUsageLedger();
  ledger.noteSpan("span_started", { id: "loop", traceId: "trace-1", type: "model_generation", requestContext: { [AGENTOS_TURN_ID_KEY]: "turn-1" } });
  ledger.noteSpan("span_ended", inference("a", { input: 1_200, cacheRead: 900, output: 40 }));
  ledger.noteSpan("span_ended", inference("b", { input: 1_500, cacheRead: 1_200, output: 90 }));
  // Mastra's metrics for the loop: the two calls summed, on the loop's span.
  const loop = { traceId: "trace-1", spanId: "loop", provider: "openai", model: "gpt-6-1-sol" };
  ledger.noteMetric(metric(INPUT, 2_700, loop));
  ledger.noteMetric(metric(CACHE_READ, 2_100, loop));
  ledger.noteMetric(metric(OUTPUT, 130, loop));
  const report = ledger.take("turn-1");
  assert.equal(report?.calls.length, 2);
  assert.equal(report?.calls.reduce((sum, call) => sum + call.inputTokens, 0), 2_700);
  assert.equal(report?.calls.reduce((sum, call) => sum + call.outputTokens, 0), 130);
});

test("a model call with no span of its own is counted from its metrics", () => {
  const ledger = new TurnUsageLedger();
  ledger.noteSpan("span_started", { id: "loop", traceId: "trace-1", type: "model_generation", requestContext: { [AGENTOS_TURN_ID_KEY]: "turn-1" } });
  ledger.noteSpan("span_ended", inference("a", { input: 1_200, output: 40 }));
  // A memory step's own model call: no span is exported for it, and Mastra
  // puts its tokens on the nearest exported span, which is not the loop.
  const hidden = { traceId: "trace-1", spanId: "processor", provider: "openai.responses", model: "gpt-6-luna" };
  ledger.noteMetric(metric(INPUT, 700, hidden));
  ledger.noteMetric(metric(OUTPUT, 20, hidden));
  ledger.noteMetric(metric(INPUT, 1_200, { traceId: "trace-1", spanId: "loop", provider: "openai", model: "gpt-6-1-sol" }));
  const report = ledger.take("turn-1");
  assert.deepEqual(
    report?.calls.map((call) => [call.model, call.inputTokens, call.outputTokens]),
    [
      ["gpt-6.1-sol", 1_200, 40],
      ["gpt-6-luna", 700, 20],
    ],
  );
});

test("a metric of another trace, or of no turn, is not counted", () => {
  const ledger = new TurnUsageLedger();
  ledger.noteTrace("trace-1", "turn-1");
  ledger.noteMetric(metric(INPUT, 500, { traceId: "trace-2", spanId: "x", provider: "openai", model: "m" }));
  ledger.noteMetric(metric(INPUT, 500, { spanId: "x", provider: "openai", model: "m" }));
  assert.equal(ledger.take("turn-1"), null);
  assert.equal(ledger.take("turn-unknown"), null);
});

test("taking a turn forgets it, and what arrives later is dropped", () => {
  const ledger = new TurnUsageLedger();
  ledger.noteTrace("trace-1", "turn-1");
  ledger.noteMetric(metric(INPUT, 100, { traceId: "trace-1", spanId: "a", provider: "anthropic", model: "claude-haiku-5-5" }));
  assert.equal(ledger.take("turn-1")?.calls.length, 1);
  assert.equal(ledger.size(), 0);
  ledger.noteMetric(metric(INPUT, 100, { traceId: "trace-1", spanId: "b", provider: "anthropic", model: "claude-haiku-5-5" }));
  assert.equal(ledger.take("turn-1"), null);
});

test("past the cap, calls of one model are summed and still counted once each", () => {
  const ledger = new TurnUsageLedger({ maxCallsPerTurn: 2 });
  ledger.noteTrace("trace-1", "turn-1");
  for (const spanId of ["a", "b", "c", "d"]) {
    const at = { traceId: "trace-1", spanId, provider: "openai", model: "gpt-6-luna" };
    ledger.noteMetric(metric(INPUT, 1_000, at));
    ledger.noteMetric(metric(OUTPUT, 10, at));
  }
  const report = ledger.take("turn-1");
  assert.equal(report?.calls.length, 3);
  const folded = report?.calls[2];
  assert.deepEqual([folded?.calls, folded?.inputTokens, folded?.outputTokens], [2, 2_000, 20]);
  const total = report?.calls.reduce((sum, call) => sum + call.calls, 0);
  assert.equal(total, 4);
});

test("a run that never reports does not pile up", () => {
  const ledger = new TurnUsageLedger({ maxTurns: 2 });
  ledger.noteTrace("trace-1", "turn-1");
  ledger.noteTrace("trace-2", "turn-2");
  ledger.noteTrace("trace-3", "turn-3");
  assert.equal(ledger.size(), 2);
  // The oldest turn is gone, and so is its trace.
  ledger.noteMetric(metric(INPUT, 100, { traceId: "trace-1", spanId: "a", provider: "openai", model: "m" }));
  assert.equal(ledger.take("turn-1"), null);
});

test("a call whose first metric carries no model takes it from the next one", () => {
  const ledger = new TurnUsageLedger();
  ledger.noteTrace("trace-1", "turn-1");
  ledger.noteMetric(metric(INPUT, 100, { traceId: "trace-1", spanId: "a" }));
  ledger.noteMetric(metric(OUTPUT, 5, { traceId: "trace-1", spanId: "a", provider: "openai", model: "gpt-6-1-sol" }));
  assert.deepEqual(
    ledger.take("turn-1")?.calls.map((call) => [call.provider, call.model]),
    [["openai", "gpt-6-1-sol"]],
  );
});

test("the turn id is read from the span's request-context snapshot", () => {
  assert.equal(turnIdOnSpan({ requestContext: { [AGENTOS_TURN_ID_KEY]: "turn-9" } }), "turn-9");
  assert.equal(turnIdOnSpan({ requestContext: { user_id: "u" } }), null);
  assert.equal(turnIdOnSpan({}), null);
  assert.equal(turnIdOnSpan(null), null);
});

test("the exporter ties a trace to its turn from a span and counts its metrics", async () => {
  const ledger = new TurnUsageLedger();
  const exporter = new TurnUsageExporter(ledger);
  const started = {
    type: TracingEventType.SPAN_STARTED,
    exportedSpan: { traceId: "trace-1", id: "root", requestContext: { [AGENTOS_TURN_ID_KEY]: "turn-1" } },
  } as unknown as TracingEvent;
  exporter.onTracingEvent(started);
  exporter.onTracingEvent({
    type: TracingEventType.SPAN_ENDED,
    exportedSpan: inference("call", { input: 400, output: 9 }),
  } as unknown as TracingEvent);
  // A span of a run that is not an Agent OS turn changes nothing.
  await exporter.exportTracingEvent({
    type: TracingEventType.SPAN_STARTED,
    exportedSpan: { traceId: "trace-2", id: "root", requestContext: { user_id: "u" } },
  } as unknown as TracingEvent);
  exporter.onMetricEvent({
    type: "metric",
    metric: { ...metric(INPUT, 800, { traceId: "trace-1", spanId: "gen", provider: "openai", model: "gpt-6-1-sol" }) },
  } as unknown as MetricEvent);
  exporter.onMetricEvent({
    type: "metric",
    metric: { ...metric(INPUT, 800, { traceId: "trace-2", spanId: "gen", provider: "openai", model: "gpt-6-1-sol" }) },
  } as unknown as MetricEvent);
  assert.equal(ledger.size(), 1);
  assert.deepEqual(
    ledger.take("turn-1")?.calls.map((call) => call.inputTokens),
    [400, 800],
  );
  await exporter.flush();
  await exporter.shutdown();
});

test("a turn's end carries its model calls, the same ones on a retry", async () => {
  const report: TurnUsageReport = {
    calls: [
      {
        provider: "openai",
        model: "gpt-6-1-sol",
        calls: 1,
        inputTokens: 900,
        cachedInputTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 30,
        reasoningTokens: 0,
      },
    ],
  };
  const bodies: Record<string, unknown>[] = [];
  let reads = 0;
  let done: () => void = () => {};
  const finished = new Promise<void>((resolve) => {
    done = resolve;
  });
  const registry = new TurnRegistry({
    retryDelaysMs: [0],
    sleep: async () => {},
    usage: (turnId) => {
      reads += 1;
      return turnId === "turn-1" ? report : null;
    },
    api: () => ({
      async call(_turnId, action, body) {
        if (action !== "complete") return new Response("{}", { status: 200 });
        bodies.push(body);
        if (bodies.length === 1) return new Response("{}", { status: 500 });
        done();
        return new Response("{}", { status: 200 });
      },
    }),
  });
  const binding = new TurnBinding({ turnId: "turn-1", agentSlug: "gina", conversationKey: "client:c1", redirect: false });
  // The live card saw the reply through: without it the run counts as interrupted and reports nothing.
  binding.cardOutcome = { kind: "done" };
  registry.start(binding, Promise.resolve());
  await finished;
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[0]?.usage, report);
  assert.deepEqual(bodies[1]?.usage, report);
  assert.equal(reads, 1);
});

test("a turn that made no model call reports no usage", async () => {
  const bodies: Record<string, unknown>[] = [];
  let done: () => void = () => {};
  const finished = new Promise<void>((resolve) => {
    done = resolve;
  });
  const registry = new TurnRegistry({
    usage: () => null,
    api: () => ({
      async call(_turnId, action, body) {
        if (action === "complete") {
          bodies.push(body);
          done();
        }
        return new Response("{}", { status: 200 });
      },
    }),
  });
  const binding = new TurnBinding({ turnId: "turn-2", agentSlug: "gina", conversationKey: "client:c2", redirect: false });
  binding.cardOutcome = { kind: "done" };
  registry.start(binding, Promise.resolve());
  await finished;
  assert.equal("usage" in (bodies[0] ?? {}), false);
});
