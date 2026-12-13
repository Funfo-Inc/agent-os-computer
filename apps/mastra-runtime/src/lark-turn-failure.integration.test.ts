/**
 * A failed Lark turn end to end, with a real Agent and the real live card:
 * the model's connection drops mid-answer (undici's `TypeError: terminated`,
 * as on 2026-12-08), the card in the chat says it is trying again
 * and loses the half reply, the turn is run again by itself on the next model
 * of the lane with the same request context, the second run's answer arrives
 * on a card of its own, and whoever waits on the turn's end hears one end: the
 * second run's.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Mastra } from "@mastra/core";
import { Agent } from "@mastra/core/agent";
import { RequestContext } from "@mastra/core/request-context";
import { LibSQLStore } from "@mastra/libsql";
import { Memory } from "@mastra/memory";
import { MockLanguageModelV3 } from "ai/test";

import { AgentActivity, installAgentActivityTracking } from "./agent-activity.js";
import { dispatchWithoutWaiting, type InboundDispatchArgs } from "./channel-dispatch.js";
import { onChannelTurnEnd } from "./channel-turn-end.js";
import { chatModel } from "./eval-model.js";
import { __setLarkTurnRetryDefaults } from "./lark-turn-failure.js";
import { LiveCardRenderer } from "./live-card.js";
import { laneFallbackCandidates } from "./model-lanes.js";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

const THREAD = "lark:oc_dm1:";
const AGENT_MODEL = "codex/gpt-6.1-sol";

installAgentActivityTracking(new AgentActivity());
__setLarkTurnRetryDefaults({ settleMs: 50 });

const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !check(); i += 1) await settled();
}

test("a Lark turn whose model connection dropped mid-answer is run again by itself", async () => {
  const prompts: string[] = [];
  const model = new MockLanguageModelV3({
    doStream: async ({ prompt }) => {
      prompts.push(JSON.stringify(prompt));
      const attempt = prompts.length;
      return {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: "stream-start", warnings: [] });
            controller.enqueue({ type: "text-start", id: "t" });
            if (attempt === 1) {
              controller.enqueue({ type: "text-delta", id: "t", delta: "まず、今月の案件一覧を確認したところ、進行中の案件は次のとおりです。" });
            }
          },
          async pull(controller) {
            if (attempt === 1) {
              // Long enough for the card to reach the chat before the drop.
              await new Promise((resolve) => setTimeout(resolve, 150));
              // The response body cut short: what undici's fetch throws.
              controller.error(
                Object.assign(new TypeError("terminated"), {
                  cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }),
                }),
              );
              return;
            }
            controller.enqueue({ type: "text-delta", id: "t", delta: "今月の案件は3件で、すべて期限内に進んでいます。" });
            controller.enqueue({ type: "text-end", id: "t" });
            controller.enqueue({ type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage });
            controller.close();
          },
        }),
      } as never;
    },
  });

  // The chat the cards go to.
  const chat: Array<{ op: "post" | "edit"; id: string; shows: string }> = [];
  const shows = (message: unknown) =>
    typeof message === "string" ? message : JSON.stringify((message as { larkCard?: unknown }).larkCard ?? message);
  const render = {
    platform: "lark",
    chatThread: {
      id: THREAD,
      post: async (message: unknown) => {
        const id = `om_card_${chat.length + 1}`;
        chat.push({ op: "post", id, shows: shows(message) });
        return { id };
      },
    },
    adapter: {
      editMessage: async (_threadId: string, id: string, message: unknown) => {
        chat.push({ op: "edit", id, shows: shows(message) });
      },
    },
  };

  const storage = new LibSQLStore({ id: "lark-turn-failure-test", url: ":memory:" });
  const contexts: unknown[] = [];
  const picked: string[] = [];
  const agent = new Agent({
    id: "deal-manager",
    name: "deal-manager",
    instructions: ({ requestContext }: { requestContext: unknown }) => {
      contexts.push(requestContext);
      return "Answer.";
    },
    model: ({ requestContext }: { requestContext: never }) => {
      picked.push(chatModel(requestContext, "deal-manager", AGENT_MODEL));
      return model as never;
    },
    memory: new Memory({ storage }),
    // As the runtime's agents are built (agents.ts).
    errorProcessorDefaults: false,
    // The live card around a stand-in for core's channel renderer, which on
    // Lark only ever gets what isn't reply text.
    outputProcessors: [
      new LiveCardRenderer({
        id: "chat-channel-render",
        processOutputStream: async (args: never) => (args as { part: unknown }).part,
      }),
    ],
  } as never);
  new Mastra({ agents: { "deal-manager": agent }, storage, logger: false });

  const requestContext = new RequestContext();
  requestContext.set("channel", { platform: "lark", isDM: true, threadId: THREAD, messageId: "om_1", userId: "ou_alice" });
  requestContext.set("__mastra_chat_channel_render", render);
  const args: InboundDispatchArgs = {
    signalContents: "今月の案件の状況を教えてください",
    attributes: {},
    signalMetadata: {},
    providerOptions: undefined,
    requestContext: requestContext as never,
    memory: { thread: "lark-dm-1", resource: "lark:ou_alice" },
  };

  const ends: boolean[] = [];
  onChannelTurnEnd("deal-manager", "lark", "om_1", (saved) => ends.push(saved));

  assert.equal(await dispatchWithoutWaiting(agent as never, args), "sent");
  // Nobody asks for the second run: the failed one brings it about.
  await until(() => ends.length === 1);
  await settled();

  assert.equal(prompts.length, 2, "the turn ran twice");
  // One end for the turn, and it is the second run's.
  assert.deepEqual(ends, [true]);

  // The first card reached the chat with the half reply, then said it was trying again without it.
  const first = chat.filter((entry) => entry.id === "om_card_1");
  assert.equal(first[0]?.op, "post");
  assert.match(first[0]?.shows ?? "", /案件一覧を確認したところ/);
  const closed = first.at(-1);
  assert.equal(closed?.op, "edit");
  assert.match(closed?.shows ?? "", /もう一度実行しています/);
  assert.doesNotMatch(closed?.shows ?? "", /案件一覧を確認したところ/);
  // No error was shown anywhere.
  for (const entry of chat) assert.doesNotMatch(entry.shows, /❌|terminated|接続が切れた/);

  // The answer is on a card of its own.
  const answer = chat.filter((entry) => entry.id !== "om_card_1");
  assert.equal(answer[0]?.op, "post");
  assert.match(answer.at(-1)?.shows ?? "", /すべて期限内に進んでいます/);

  // The second run: told what happened, reading the unanswered message, as the same turn.
  assert.match(prompts[1] ?? "", /failed with a temporary error on our side/);
  assert.match(prompts[1] ?? "", /今月の案件の状況を教えてください/);
  assert.equal(contexts.at(-1), requestContext);
  // On the next model of the lane, not the one whose connection dropped.
  assert.equal(picked[0], AGENT_MODEL);
  assert.equal(picked.at(-1), laneFallbackCandidates(AGENT_MODEL)[0]);
});
