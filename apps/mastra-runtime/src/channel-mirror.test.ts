import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { ChannelHandlers } from "@mastra/core/channels";

import { agentActivity } from "./agent-activity.js";
import type { ChannelAck } from "./channel-ack.js";
import { channelMessageMentionedAgent } from "./channel-arrivals.js";
import { channelMirrorHandlers } from "./channel-mirror.js";

type DirectMessageHandler = (
  thread: never,
  message: never,
  defaultHandler: () => Promise<void>,
) => Promise<void>;

// `onDirectMessage` is typed `ChannelHandler | false` (false = drop the
// message); channelMirrorHandlers always installs the function form.
const directMessageHandler = (handlers: ChannelHandlers): DirectMessageHandler =>
  handlers.onDirectMessage as unknown as DirectMessageHandler;

// The mirror POST is fire-and-forget behind `loadEnv().agentOsApiUrl`; with no
// APP_URL set it short-circuits, so these tests exercise the ack path only.
process.env.TENANT_ID ??= "t_test";
process.env.FUNFO_GATEWAY_SECRET ??= "secret";

function recordingAck(): ChannelAck & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    begin: (threadId, messageId) => calls.push(`begin:${threadId}:${messageId}`),
    settle: (threadId, messageId) => calls.push(`settle:${threadId}:${messageId}`),
  };
}

const thread = { id: "lark:oc_1:om_a", channelId: "oc_1", isDM: true } as never;
const message = { id: "om_a", author: { fullName: "Rin" } } as never;

const deps = (ack: ChannelAck) => ({
  storage: {} as never,
  agentSlug: "leader",
  platform: "lark",
  ack,
});

describe("channelMirrorHandlers and work in progress", () => {
  it("counts a message as work from the moment it arrives until it has been handed to the run", async () => {
    const handlers = channelMirrorHandlers({ ...deps(recordingAck()), agentSlug: "counted" });
    let dispatched!: () => void;
    const handled = directMessageHandler(handlers)(
      thread,
      message,
      () => new Promise<void>((resolve) => {
        dispatched = resolve;
      }),
    );
    assert.ok(agentActivity().busyAgentIds().includes("counted"));

    await new Promise((resolve) => setImmediate(resolve));
    dispatched();
    await handled;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(agentActivity().busyAgentIds().includes("counted"), false);
  });
});

describe("channelMirrorHandlers ack lifecycle", () => {
  it("acks the inbound message and leaves the marker up when the handler returns", async () => {
    const ack = recordingAck();
    const handlers = channelMirrorHandlers(deps(ack));

    await directMessageHandler(handlers)(thread, message, async () => {});

    // The handler only queues the run — the reply lands seconds later, so the
    // marker must NOT be cleared here (channel-ack.ts clears it on first post).
    assert.deepEqual(ack.calls, ["begin:lark:oc_1:om_a:om_a"]);
  });

  it("clears the marker when the default handler throws", async () => {
    const ack = recordingAck();
    const handlers = channelMirrorHandlers(deps(ack));

    await assert.rejects(
      () =>
        directMessageHandler(handlers)(thread, message, async () => {
          throw new Error("thread creation failed");
        }),
      /thread creation failed/,
    );

    assert.deepEqual(ack.calls, ["begin:lark:oc_1:om_a:om_a", "settle:lark:oc_1:om_a:om_a"]);
  });
});

describe("channelMirrorHandlers before the turn starts", () => {
  const groupThread = { id: "lark:oc_1:om_g", channelId: "oc_1", isDM: false } as never;
  const run = async (target: never, inbound: unknown): Promise<void> => {
    const handlers = channelMirrorHandlers(deps(recordingAck()));
    await directMessageHandler(handlers)(target, inbound as never, async () => {});
  };

  it("notes a group mention for the prompt builder", async () => {
    await run(groupThread, { id: "om_mention", isMention: true, author: { fullName: "今井" } });
    assert.equal(channelMessageMentionedAgent("lark", "om_mention"), true);
  });

  it("does not note a group message that didn't mention the agent, or a DM", async () => {
    await run(groupThread, { id: "om_plain", isMention: false, author: { fullName: "今井" } });
    await run(thread, { id: "om_dm", isMention: true, author: { fullName: "今井" } });
    assert.equal(channelMessageMentionedAgent("lark", "om_plain"), false);
    assert.equal(channelMessageMentionedAgent("lark", "om_dm"), false);
  });

  it("stops an unknown sender reaching the model as a bot, and leaves real answers alone", async () => {
    const person = { id: "om_p", author: { fullName: "今井", isBot: "unknown" } };
    const bot = { id: "om_b", author: { fullName: "Other bot", isBot: true } };
    await run(groupThread, person);
    await run(groupThread, bot);
    assert.equal(person.author.isBot, false);
    assert.equal(bot.author.isBot, true);
  });
});
