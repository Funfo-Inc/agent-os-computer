/**
 * Pins the core contract channel-turn-retry.ts stands on, with a real Agent:
 * a run whose model breaks off after its answer started ends as failed (so
 * channel-turn-end.ts reports the turn unsaved), and a reminder signal sent to
 * the same thread afterwards wakes a second run that carries the first run's
 * request context, reads the person's unanswered message, reports its end
 * under the same channel message, and picks its model as the next of the lane.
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
import { retryChannelTurn } from "./channel-turn-retry.js";
import { chatModel } from "./eval-model.js";
import { laneFallbackCandidates } from "./model-lanes.js";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

const THREAD = "line:Ucustomer1";
const NOTE = "Your previous attempt failed. Answer the customer's latest message now.";
const AGENT_MODEL = "codex/gpt-6.1-sol";

installAgentActivityTracking(new AgentActivity());

const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !check(); i += 1) await settled();
}

test("a turn whose model broke off mid-answer is run again by a reminder, as the same turn", async () => {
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
              // The provider's failure after the response committed.
              controller.enqueue({ type: "text-delta", id: "t", delta: "まず、プリンターの" });
              controller.enqueue({
                type: "error",
                error: { type: "error", error: { code: "server_is_overloaded", message: "Our servers are currently overloaded." } },
              });
              controller.close();
              return;
            }
            controller.enqueue({ type: "text-delta", id: "t", delta: "プリンターの電源を入れ直してください。" });
            controller.enqueue({ type: "text-end", id: "t" });
            controller.enqueue({ type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage });
            controller.close();
          },
        }),
      } as never;
    },
  });

  const storage = new LibSQLStore({ id: "channel-turn-retry-test", url: ":memory:" });
  const contexts: unknown[] = [];
  // The model each run asked for, as agents.ts picks it.
  const picked: string[] = [];
  const agent = new Agent({
    id: "support",
    name: "support",
    instructions: ({ requestContext }: { requestContext: unknown }) => {
      contexts.push(requestContext);
      return "Answer.";
    },
    model: ({ requestContext }: { requestContext: never }) => {
      picked.push(chatModel(requestContext, "support", AGENT_MODEL));
      return model as never;
    },
    memory: new Memory({ storage }),
    // As the runtime's agents are built (agents.ts): core's own stream-error
    // retry is off, because it keeps the failed attempt's half answer in the reply.
    errorProcessorDefaults: false,
  } as never);
  new Mastra({ agents: { support: agent }, storage, logger: false });

  const requestContext = new RequestContext();
  requestContext.set("channel", { platform: "line", isDM: true, threadId: THREAD, messageId: "m1" });
  const args: InboundDispatchArgs = {
    signalContents: "注文が印刷されません",
    attributes: {},
    signalMetadata: {},
    providerOptions: undefined,
    requestContext: requestContext as never,
    memory: { thread: "line-dm-1", resource: "line:Ucustomer1" },
  };

  const ends: boolean[] = [];
  const watch = () => onChannelTurnEnd("support", "line", "m1", (saved) => ends.push(saved));

  watch();
  assert.equal(await dispatchWithoutWaiting(agent as never, args), "sent");
  await until(() => ends.length === 1);
  // The broken run reports its turn as not saved: the signal to run it again.
  assert.deepEqual(ends, [false]);
  assert.equal(prompts.length, 1);
  assert.deepEqual([...new Set(picked)], [AGENT_MODEL]);
  picked.length = 0;

  watch();
  assert.equal(await retryChannelTurn("line", THREAD, NOTE, "support"), "started");
  await until(() => ends.length === 2);
  assert.deepEqual(ends, [false, true]);
  assert.equal(prompts.length, 2);

  // The second run reads the reminder and the message nobody answered.
  assert.match(prompts[1] ?? "", /Your previous attempt failed/);
  assert.match(prompts[1] ?? "", /注文が印刷されません/);
  // Same request context: same sender, same tools, same chat to render into.
  assert.equal(contexts.at(-1), requestContext);
  // On the next model of the lane, not the one that broke.
  assert.deepEqual([...new Set(picked)], [laneFallbackCandidates(AGENT_MODEL)[0]]);

  // With no run left, a later reminder would start a third: nothing is stuck.
  watch();
  assert.equal(await retryChannelTurn("line", THREAD, NOTE, "support"), "started");
  await until(() => ends.length === 3);
});
