// A whole channel turn through core: a real Agent with a channel attached, a
// scripted model that calls a tool and `reply_buttons` and then answers, and
// the real (patched) Lark adapter with only its network channel faked. Proves
// what unit tests of the pieces can't: on Lark the turn is ONE live card that
// ends as the answer with its button inside; with the live card off, the
// button card lands right AFTER the answer.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";

import { createLarkAdapter } from "@larksuite/vercel-chat-adapter";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { patchLarkCardMarkdown } from "./channels.js";
import { __clearLiveCards } from "./live-card.js";
import { __clearReplyButtons } from "./reply-buttons.js";
import { replyButtonsTool } from "./tools/reply-buttons.js";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

const lookupTool = createTool({
  id: "lookup",
  description: "Look something up.",
  inputSchema: z.object({}),
  execute: async () => ({ ok: true }),
});

type Delivery = { kind: "text" | "card" | "update"; body: unknown };

async function runTurn(): Promise<Delivery[]> {
  const { Agent } = await import("@mastra/core/agent");
  const { RequestContext } = await import("@mastra/core/request-context");
  const { MockLanguageModelV3 } = await import("ai/test");

  const threadId = "lark:oc_group:om_1";
  const delivered: Delivery[] = [];
  const adapter = patchLarkCardMarkdown(createLarkAdapter({ appId: "cli_test", appSecret: "secret", domain: "lark" }));
  (adapter as unknown as { channel: unknown }).channel = {
    send: async (_to: string, input: { markdown?: string; card?: unknown }) => {
      // Text takes a real round trip, as it does against Lark. Recorded when
      // the send COMPLETES: anything that doesn't wait for the answer to land
      // would get its card in first.
      if (!input.card) await new Promise((resolve) => setTimeout(resolve, 150));
      delivered.push(input.card ? { kind: "card", body: input.card } : { kind: "text", body: input.markdown });
      return { messageId: `om_${delivered.length + 1}` };
    },
    updateCard: async (_messageId: string, card: unknown) => {
      delivered.push({ kind: "update", body: card });
    },
  };

  let calls = 0;
  const model = new MockLanguageModelV3({
    doStream: async () => {
      calls += 1;
      const first = calls === 1;
      return {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: "stream-start", warnings: [] });
            if (first) {
              controller.enqueue({ type: "tool-call", toolCallId: "call_0", toolName: "lookup", input: "{}" });
              controller.enqueue({
                type: "tool-call",
                toolCallId: "call_1",
                toolName: "reply_buttons",
                input: JSON.stringify({ buttons: [{ label: "Open the report", url: "https://example.com/report/42" }] }),
              });
              controller.enqueue({ type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage });
            } else {
              controller.enqueue({ type: "text-start", id: "t" });
              controller.enqueue({ type: "text-delta", id: "t", delta: "The report is ready — tap the button below." });
              controller.enqueue({ type: "text-end", id: "t" });
              controller.enqueue({ type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage });
            }
            controller.close();
          },
        }),
      };
    },
  });

  const agent = new Agent({
    id: "assistant",
    name: "Assistant",
    instructions: "Help.",
    model,
    tools: { lookup: lookupTool, reply_buttons: replyButtonsTool },
    channels: { adapters: { lark: { adapter, gateway: false, formatToolCall: () => null } } },
  } as never);

  // What core's inbound pipeline puts on the request context for a channel
  // turn: the channel coordinates, and the render context the channel
  // renderer reads (only the fields the drivers touch).
  const requestContext = new RequestContext();
  requestContext.set("channel", { platform: "lark", threadId, messageId: "om_1", isDM: false, userId: "ou_alice" });
  requestContext.set("__mastra_chat_channel_render", {
    platform: "lark",
    adapter,
    chatThread: { id: threadId, post: (message: unknown) => adapter.postMessage(threadId, message as never) },
    streaming: { enabled: false },
    toolDisplay: "hidden",
    channelToolNames: new Set(),
    wrapStream: (s: unknown) => s,
    onApprovalPosted: () => {},
    getPendingApproval: () => undefined,
    takePendingApproval: () => undefined,
    textFormat: "markdown",
    logger: undefined,
  });

  const output = await agent.stream("Make me the report", { requestContext, maxSteps: 4 } as never);
  await output.consumeStream();
  assert.equal(calls, 2, "tool step, then the answer");
  return delivered;
}

let previousSwitch: string | undefined;
beforeEach(() => {
  __clearReplyButtons();
  __clearLiveCards();
  previousSwitch = process.env.LARK_LIVE_CARD;
});
afterEach(() => {
  if (previousSwitch === undefined) delete process.env.LARK_LIVE_CARD;
  else process.env.LARK_LIVE_CARD = previousSwitch;
});

it("Lark: one live card shows the step, then becomes the answer with its button", async () => {
  const delivered = await runTurn();
  const kinds = delivered.map((d) => d.kind);
  assert.equal(kinds.filter((k) => k !== "update").length, 1, `one message only — got ${JSON.stringify(kinds)}`);
  assert.equal(kinds[0], "card");
  assert.match(JSON.stringify(delivered[0]!.body), /⚙️ Lookup/, "the step shows while it works");
  assert.match(JSON.stringify(delivered[0]!.body), /Working on it/);
  const final = JSON.stringify(delivered.at(-1)!.body);
  assert.equal(delivered.at(-1)!.kind, "update");
  assert.match(final, /The report is ready — tap the button below\./);
  assert.match(final, /"type":"open_url","default_url":"https:\/\/example.com\/report\/42"/);
  assert.match(final, /✓ 1 step · \d+s/);
  assert.doesNotMatch(final, /Working on it/);
});

it("with the live card off: the answer, then the button card under it", async () => {
  process.env.LARK_LIVE_CARD = "off";
  const delivered = await runTurn();
  assert.deepEqual(
    delivered.map((d) => d.kind),
    ["text", "card"],
    `answer first, buttons under it — got ${JSON.stringify(delivered)}`,
  );
  assert.match(String(delivered[0]!.body), /tap the button below/);
  assert.match(JSON.stringify(delivered[1]!.body), /"type":"open_url","default_url":"https:\/\/example.com\/report\/42"/);
});
