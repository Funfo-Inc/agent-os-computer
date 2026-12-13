import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import type { ChannelHandler } from "@mastra/core/channels";

import { clearChannelLinkCache, type ChannelPairingClient } from "./channel-pairing.js";
import { withImessagePairingGate } from "./imessage-pairing.js";

type HandlerThread = Parameters<ChannelHandler>[0];
type HandlerMessage = Parameters<ChannelHandler>[1];

function harness(client: ChannelPairingClient, dmPolicy: "paired" | "open" = "paired") {
  const posts: unknown[] = [];
  let agentRuns = 0;
  const thread = {
    id: "imessage:chat_1",
    post: async (message: unknown) => {
      posts.push(message);
      return {} as never;
    },
  } as unknown as HandlerThread;
  const handlers = withImessagePairingGate(
    {
      onDirectMessage: async () => {
        agentRuns += 1;
      },
    },
    { agentSlug: "agent", dmPolicy, client },
  );
  const send = async (text: string) => {
    const message = {
      id: `m-${text}`,
      text,
      author: { userId: "+14155550199", userName: "+14155550199", fullName: "+14155550199", isBot: false, isMe: false },
    } as unknown as HandlerMessage;
    const handler = handlers.onDirectMessage as ChannelHandler;
    await handler(thread, message, async () => undefined, {} as never);
  };
  return { posts, send, runs: () => agentRuns };
}

describe("withImessagePairingGate", () => {
  beforeEach(() => clearChannelLinkCache());

  it("asks an unlinked number to pair instead of invoking the agent", async () => {
    const { posts, send, runs } = harness({
      isLinked: async () => false,
      claim: async () => ({ ok: false, displayName: null }),
    });
    await send("hello?");
    assert.equal(runs(), 0);
    assert.match(String(posts[0]), /text it here to link your phone/);
  });

  it("claims a texted code against the sender's handle, never as a prompt", async () => {
    const claims: Array<[string, string]> = [];
    const { posts, send, runs } = harness({
      isLinked: async () => false,
      claim: async (code, handle) => {
        claims.push([code, handle]);
        return { ok: true, displayName: "Hanako" };
      },
    });
    await send("123456");
    assert.deepEqual(claims, [["123456", "+14155550199"]]);
    assert.equal(runs(), 0);
    assert.equal(posts[0], "Linked to Hanako. You can talk to me here now.");
    // The fresh link is cached, so the next text goes straight to the agent.
    await send("what's on my calendar?");
    assert.equal(runs(), 1);
  });

  it("passes linked numbers through, and everyone under the open policy", async () => {
    const linked = harness({ isLinked: async () => true, claim: async () => ({ ok: false, displayName: null }) });
    await linked.send("hi");
    assert.equal(linked.runs(), 1);

    const open = harness(
      { isLinked: async () => false, claim: async () => ({ ok: false, displayName: null }) },
      "open",
    );
    await open.send("hi");
    assert.equal(open.runs(), 1);
  });
});
