/**
 * Pins the Mastra contract turn-usage.ts relies on: a real agent loop, traced
 * by a real `Observability`, hands the exporter (1) a span whose request-context
 * snapshot carries the turn's id, (2) a `model_inference` span per call to the
 * provider, with that call's usage and the provider and model, and (3) token
 * metrics for the loop as a whole, on its `model_generation` span.
 *
 * The unit tests feed the ledger by hand. This one fails when a Mastra bump
 * changes what the bus sends: a turn would otherwise start reporting nothing,
 * or every token twice, without any other test noticing.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Agent } from "@mastra/core/agent";
import { Mastra } from "@mastra/core/mastra";
import { RequestContext } from "@mastra/core/request-context";
import { createTool } from "@mastra/core/tools";
import { Observability } from "@mastra/observability";
import { MockLanguageModelV3 } from "ai/test";
import { z } from "zod";

import { AGENTOS_TURN_ID_KEY, TurnUsageExporter, TurnUsageLedger } from "./turn-usage.js";

function partsStream(parts: unknown[]): ReadableStream<unknown> {
  return new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
}

/** First call: a tool call over a mostly cached prompt. Second call: the answer, with reasoning. */
function scriptedModel() {
  let calls = 0;
  return new MockLanguageModelV3({
    provider: "openai.responses",
    modelId: "gpt-6.1-sol",
    doStream: async () => {
      calls += 1;
      const head = [
        { type: "stream-start", warnings: [] },
        { type: "response-metadata", id: `r${calls}`, modelId: "gpt-6.1-sol", timestamp: new Date() },
      ];
      const parts =
        calls === 1
          ? [
              ...head,
              { type: "tool-call", toolCallId: "call-1", toolName: "tick", input: JSON.stringify({ n: 1 }) },
              {
                type: "finish",
                finishReason: { unified: "tool-calls", raw: "tool_calls" },
                usage: {
                  inputTokens: { total: 1_200, noCache: 200, cacheRead: 900, cacheWrite: 100 },
                  outputTokens: { total: 40, text: 40, reasoning: 0 },
                },
              },
            ]
          : [
              ...head,
              { type: "text-start", id: "t" },
              { type: "text-delta", id: "t", delta: "done" },
              { type: "text-end", id: "t" },
              {
                type: "finish",
                finishReason: { unified: "stop", raw: "stop" },
                usage: {
                  inputTokens: { total: 1_500, noCache: 300, cacheRead: 1_200, cacheWrite: 0 },
                  outputTokens: { total: 90, text: 60, reasoning: 30 },
                },
              },
            ];
      return { stream: partsStream(parts) } as never;
    },
  });
}

const tick = createTool({
  id: "tick",
  description: "Counts a step.",
  inputSchema: z.object({ n: z.number() }),
  execute: async (input) => ({ n: input.n }),
});

async function runTurn(ledger: TurnUsageLedger, turnId: string | null) {
  const agent = new Agent({
    id: "gina",
    name: "Gina",
    instructions: "Call tick once, then answer.",
    model: scriptedModel() as never,
    tools: { tick },
  });
  const observability = new Observability({
    configs: {
      default: { serviceName: "turn-usage-test", exporters: [new TurnUsageExporter(ledger)] },
    },
  });
  const mastra = new Mastra({ agents: { gina: agent }, observability, logger: false });
  const requestContext = new RequestContext();
  if (turnId) requestContext.set(AGENTOS_TURN_ID_KEY, turnId);
  const result = await mastra.getAgent("gina").stream([{ role: "user", content: "go" }], { requestContext } as never);
  for await (const _chunk of result.fullStream as AsyncIterable<unknown>) {
    // Drain: the run ends when its stream does.
  }
  await result.finishReason;
  await observability.shutdown();
}

test("a real agent loop reports each model call of its turn", async () => {
  const ledger = new TurnUsageLedger();
  await runTurn(ledger, "turn-1");

  const report = ledger.take("turn-1");
  assert.ok(report, "the turn reported no usage");
  assert.equal(report.calls.length, 2);
  const [first, second] = report.calls;
  assert.deepEqual(
    [first?.inputTokens, first?.cachedInputTokens, first?.cacheWriteTokens, first?.outputTokens, first?.reasoningTokens],
    [1_200, 900, 100, 40, 0],
  );
  assert.deepEqual(
    [second?.inputTokens, second?.cachedInputTokens, second?.cacheWriteTokens, second?.outputTokens, second?.reasoningTokens],
    [1_500, 1_200, 0, 90, 30],
  );
  for (const call of report.calls) {
    assert.equal(call.calls, 1);
    assert.equal(call.provider, "openai.responses");
    assert.equal(call.model, "gpt-6.1-sol");
  }
});

test("a run that is not an Agent OS turn is not tracked", async () => {
  const ledger = new TurnUsageLedger();
  await runTurn(ledger, null);
  assert.equal(ledger.size(), 0);
});
