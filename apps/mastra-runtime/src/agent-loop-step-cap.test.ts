/**
 * Pins the Mastra contract the runtime's `defaultOptions` relies on for its
 * "no step cap" (agents.ts): `stopWhen: () => false` lets a turn run past
 * Mastra's default `stepCountIs(5)`, and an explicit per-call `maxSteps`
 * (agent_run's `max_steps`) still wins over it. A scripted mock model asks for
 * a tool on each of its first TOOL_STEPS calls and only then answers, so the
 * final text exists only if the loop was allowed to get there.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Agent } from "@mastra/core/agent";
import { createTool } from "@mastra/core/tools";
import { MockLanguageModelV3 } from "ai/test";
import { z } from "zod";

/** Well past Mastra's default cap of 5 and past any per-call cap the tests set. */
const TOOL_STEPS = 9;

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

function partsStream(parts: unknown[]): ReadableStream<unknown> {
  return new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
}

/** A model that calls `tick` on its first TOOL_STEPS turns, then answers in text. */
function scriptedModel() {
  let calls = 0;
  const model = new MockLanguageModelV3({
    doStream: async () => {
      calls += 1;
      const head = [
        { type: "stream-start", warnings: [] },
        { type: "response-metadata", id: `r${calls}`, modelId: "mock", timestamp: new Date() },
      ];
      const parts =
        calls <= TOOL_STEPS
          ? [
              ...head,
              {
                type: "tool-call",
                toolCallId: `call-${calls}`,
                toolName: "tick",
                input: JSON.stringify({ n: calls }),
              },
              { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage },
            ]
          : [
              ...head,
              { type: "text-start", id: "t" },
              { type: "text-delta", id: "t", delta: `done after ${calls - 1} tool calls` },
              { type: "text-end", id: "t" },
              { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
            ];
      return { stream: partsStream(parts) } as never;
    },
  });
  return { model, calls: () => calls };
}

const tick = createTool({
  id: "tick",
  description: "Counts a step.",
  inputSchema: z.object({ n: z.number() }),
  execute: async (input) => ({ n: input.n }),
});

function agentWith(model: MockLanguageModelV3, defaultOptions?: () => Record<string, unknown>) {
  return new Agent({
    id: "looper",
    name: "looper",
    instructions: "Call tick until told otherwise.",
    model: model as never,
    tools: { tick },
    // Same DynamicArgument form agents.ts uses for its defaultOptions.
    ...(defaultOptions ? { defaultOptions: defaultOptions as never } : {}),
  });
}

async function runLoop(agent: Agent, options: Record<string, unknown> = {}) {
  const result = await agent.stream([{ role: "user", content: "go" }], options as never);
  let toolCalls = 0;
  let text = "";
  for await (const chunk of result.fullStream as AsyncIterable<{
    type: string;
    payload?: { text?: string };
  }>) {
    if (chunk.type === "tool-call") toolCalls += 1;
    if (chunk.type === "text-delta") text += chunk.payload?.text ?? "";
  }
  return { toolCalls, text, finishReason: await result.finishReason };
}

test("stopWhen: () => false lets a turn run past Mastra's default of 5 steps", async () => {
  const { model, calls } = scriptedModel();
  const agent = agentWith(model, () => ({ stopWhen: () => false }));

  const run = await runLoop(agent);

  assert.equal(run.toolCalls, TOOL_STEPS);
  assert.equal(run.text, `done after ${TOOL_STEPS} tool calls`);
  assert.equal(calls(), TOOL_STEPS + 1);
  assert.equal(run.finishReason, "stop");
});

test("control: without it Mastra stops at 5 and the turn ends with no answer", async () => {
  const { model, calls } = scriptedModel();
  const agent = agentWith(model);

  const run = await runLoop(agent);

  assert.equal(run.toolCalls, 5);
  assert.equal(run.text, "");
  assert.equal(calls(), 5);
});

test("an explicit per-call maxSteps still wins over the never-stop default", async () => {
  const { model, calls } = scriptedModel();
  const agent = agentWith(model, () => ({ stopWhen: () => false }));

  const run = await runLoop(agent, { maxSteps: 3 });

  assert.equal(run.toolCalls, 3);
  assert.equal(run.text, "");
  assert.equal(calls(), 3);
});
