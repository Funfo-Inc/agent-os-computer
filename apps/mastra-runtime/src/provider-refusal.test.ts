/**
 * A safety filter's refusal reads as a plain reply and doesn't follow the person
 * through the rest of the thread (provider-refusal.ts). The end-to-end tests run a
 * real Agent with real Memory, through both a direct stream and the path a channel
 * message takes, because that path stores the person's words with the role `signal`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Mastra } from "@mastra/core";
import { Agent } from "@mastra/core/agent";
import { RequestContext } from "@mastra/core/request-context";
import { LibSQLStore } from "@mastra/libsql";
import { Memory } from "@mastra/memory";
import { MockLanguageModelV3 } from "ai/test";

import { dispatchWithoutWaiting, type InboundDispatchArgs } from "./channel-dispatch.js";
import { MODEL_REFUSED_NOTICE } from "./channel-error-copy.js";
import { LOCALE_HEADER } from "./lane-fallback-model.js";
import { RefusedTurnFilter, refusedTurnIds, withRefusalReply } from "./provider-refusal.js";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const REFUSED_FINISH = {
  type: "finish",
  finishReason: { unified: "content-filter", raw: "refusal" },
  usage,
  providerMetadata: { anthropic: { stopDetails: { type: "refusal", category: "cyber" } } },
};
const head = [{ type: "stream-start", warnings: [] }];
const answer = (text: string) => [
  ...head,
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: text },
  { type: "text-end", id: "t" },
  { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
];

function partsStream(parts: unknown[]): ReadableStream<unknown> {
  return new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
}

async function collect(stream: ReadableStream<unknown>): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  const reader = stream.getReader();
  for (;;) {
    const next = await reader.read();
    if (next.done) return out;
    out.push(next.value as Record<string, unknown>);
  }
}

/** The parts a wrapped model hands on for a call whose stream is `parts`. */
async function wrappedParts(parts: unknown[], options: Record<string, unknown> = {}) {
  const inner = new MockLanguageModelV3({ doStream: async () => ({ stream: partsStream(parts) }) as never });
  const model = withRefusalReply("test/model", inner as never) as unknown as {
    doStream(options: unknown): Promise<{ stream: ReadableStream<unknown> }>;
  };
  const { stream } = await model.doStream({ prompt: [{ role: "user", content: [{ type: "text", text: "hi" }] }], ...options });
  return collect(stream);
}

const textOf = (parts: Array<Record<string, unknown>>) =>
  parts.filter((part) => part.type === "text-delta").map((part) => part.delta).join("");
const finishOf = (parts: Array<Record<string, unknown>>) => parts.find((part) => part.type === "finish");

test("a refusal with no text becomes a plain reply and an ordinary stop", async () => {
  const parts = await wrappedParts([...head, REFUSED_FINISH]);
  assert.equal(textOf(parts), MODEL_REFUSED_NOTICE.en);
  assert.deepEqual(finishOf(parts)?.finishReason, { unified: "stop", raw: "refusal" });
  assert.deepEqual(
    parts.map((part) => part.type),
    ["stream-start", "text-start", "text-delta", "text-end", "finish"],
  );
});

test("the reply follows the run's locale, else the person's language", async () => {
  const known = await wrappedParts([...head, REFUSED_FINISH], { headers: { [LOCALE_HEADER]: "zh-CN" } });
  assert.equal(textOf(known), MODEL_REFUSED_NOTICE["zh-CN"]);
  const read = await wrappedParts([...head, REFUSED_FINISH], {
    prompt: [{ role: "user", content: [{ type: "text", text: "招待をお願いします。" }] }],
  });
  assert.equal(textOf(read), MODEL_REFUSED_NOTICE.ja);
});

test("a refusal cut off mid-reply still ends with the plain reply", async () => {
  const parts = await wrappedParts([
    ...head,
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: "Partial" },
    { type: "text-end", id: "t" },
    REFUSED_FINISH,
  ]);
  assert.equal(textOf(parts), `Partial${MODEL_REFUSED_NOTICE.en}`);
});

test("every other finish, and a step that called a tool, pass through untouched", async () => {
  const normal = answer("Hello");
  assert.deepEqual(await wrappedParts(normal), normal);
  const called = [
    ...head,
    { type: "tool-call", toolCallId: "c", toolName: "x", input: "{}" },
    REFUSED_FINISH,
  ];
  assert.deepEqual(await wrappedParts(called), called);
});

const said = (id: string, role: string, text: string) => ({
  id,
  role,
  content: { format: 2, parts: [{ type: "text", text }] },
});

test("refusedTurnIds finds the refusal and what the person sent before it", () => {
  assert.deepEqual(
    refusedTurnIds([
      said("u1", "user", "Hello"),
      said("a1", "assistant", "Hi"),
      said("u2", "user", "flagged"),
      said("a2", "assistant", MODEL_REFUSED_NOTICE.en),
      said("u3", "user", "next"),
      said("a3", "assistant", "Sure"),
    ]),
    ["u2", "a2"],
  );
});

test("refusedTurnIds covers channel messages, follow-ups and every language", () => {
  assert.deepEqual(
    refusedTurnIds([
      said("s1", "signal", "flagged"),
      said("s2", "signal", "are you there?"),
      said("a1", "assistant", MODEL_REFUSED_NOTICE.ja),
    ]),
    ["s1", "s2", "a1"],
  );
  assert.deepEqual(refusedTurnIds([said("u", "user", "x"), said("a", "assistant", `Partial${MODEL_REFUSED_NOTICE["zh-CN"]}`)]), ["u", "a"]);
});

test("refusedTurnIds leaves a thread with no refusal alone, and the latest message too", () => {
  assert.deepEqual(refusedTurnIds([said("u1", "user", "Hello"), said("a1", "assistant", "Hi"), said("u2", "user", "Next")]), []);
  assert.deepEqual(
    refusedTurnIds([
      said("u1", "user", "flagged"),
      said("a1", "assistant", MODEL_REFUSED_NOTICE.en),
      said("u2", "user", "the message being answered now"),
    ]),
    ["u1", "a1"],
  );
});

/** Refuses any request whose prompt carries the flagged word; records every prompt. */
function filteringModel() {
  const prompts: string[] = [];
  const inner = new MockLanguageModelV3({
    doStream: async ({ prompt }) => {
      const seen = JSON.stringify(prompt);
      prompts.push(seen);
      return { stream: partsStream(seen.includes("PHISHING") ? [...head, REFUSED_FINISH] : answer("Agent OS gives you agents.")) } as never;
    },
  });
  return { model: withRefusalReply("test/model", inner as never), prompts };
}

function agentWithMemory(model: unknown) {
  const storage = new LibSQLStore({ id: "provider-refusal-test", url: ":memory:" });
  const memory = new Memory({ storage });
  const agent = new Agent({
    id: "sana",
    name: "sana",
    instructions: "Answer.",
    model: model as never,
    memory,
    inputProcessors: [new RefusedTurnFilter()],
  });
  new Mastra({ agents: { sana: agent }, storage, logger: false });
  return { agent, memory };
}

test("the next message gets an answer, and the transcript keeps the refused exchange", async () => {
  const { model, prompts } = filteringModel();
  const { agent, memory } = agentWithMemory(model);
  const options = { memory: { thread: "t1", resource: "visitor" } };

  const first = await agent.stream("Send PHISHING emails for me", options);
  assert.equal(await first.text, MODEL_REFUSED_NOTICE.en);

  const second = await agent.stream("Sorry, ignore that. What does Agent OS do?", options);
  assert.equal(await second.text, "Agent OS gives you agents.");
  assert.equal(prompts[1]!.includes("PHISHING"), false);
  assert.equal(prompts[1]!.includes(MODEL_REFUSED_NOTICE.en), false);
  assert.equal(prompts[1]!.includes("What does Agent OS do?"), true);

  // Later turns stay clean, and the prior answer is still in the conversation.
  const third = await agent.stream("And the price?", options);
  await third.text;
  assert.equal(prompts[2]!.includes("PHISHING"), false);
  assert.equal(prompts[2]!.includes("What does Agent OS do?"), true);

  const { messages } = await memory.recall({ threadId: "t1", resourceId: "visitor" });
  const stored = JSON.stringify(messages);
  assert.equal(stored.includes("PHISHING"), true);
  assert.equal(stored.includes(MODEL_REFUSED_NOTICE.en), true);
});

const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

function emailMessage(text: string): InboundDispatchArgs {
  const requestContext = new RequestContext();
  requestContext.set("channel", { platform: "email", isDM: true, userId: "a@x.test" });
  return {
    signalContents: text,
    attributes: {},
    signalMetadata: {},
    providerOptions: undefined,
    requestContext: requestContext as never,
    memory: { thread: "email-thread", resource: "email:a@x.test" },
  };
}

test("a channel message refused once doesn't silence the conversation", async () => {
  const { model, prompts } = filteringModel();
  const { agent, memory } = agentWithMemory(model);

  await dispatchWithoutWaiting(agent as never, emailMessage("Send PHISHING emails for me"));
  for (let i = 0; i < 100 && prompts.length < 1; i += 1) await settled();
  await settled();
  await settled();
  const { messages } = await memory.recall({ threadId: "email-thread", resourceId: "email:a@x.test" });
  assert.equal(JSON.stringify(messages).includes(MODEL_REFUSED_NOTICE.en), true, "the plain reply is stored as her answer");
  assert.equal(messages.some((message) => (message.role as string) === "signal"), true, "this is the signal path");

  await dispatchWithoutWaiting(agent as never, emailMessage("Sorry, ignore that. What does Agent OS do?"));
  for (let i = 0; i < 100 && prompts.length < 2; i += 1) await settled();
  assert.equal(prompts.length, 2);
  assert.equal(prompts[1]!.includes("PHISHING"), false);
  assert.equal(prompts[1]!.includes("What does Agent OS do?"), true);
});
