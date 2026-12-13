import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import type { ChannelHandler, ChannelHandlers } from "@mastra/core/channels";

import { combineChannelHandlers } from "./channels.js";
import { clearLineLinkCache, withLinePairingGate, type LinePairingClient } from "./line-pairing.js";

type HandlerThread = Parameters<ChannelHandler>[0];
type HandlerMessage = Parameters<ChannelHandler>[1];

function fakeThread(posts: unknown[]): HandlerThread {
  return {
    id: "line:U1",
    post: async (message: unknown) => {
      posts.push(message);
      return {} as never;
    },
  } as unknown as HandlerThread;
}

function fakeMessage(text: string): HandlerMessage {
  return {
    id: "m1",
    text,
    author: { userId: "U1", userName: "Taro", fullName: "Taro", isBot: false, isMe: false },
  } as unknown as HandlerMessage;
}

function stubClient(overrides: Partial<LinePairingClient> = {}): {
  client: LinePairingClient;
  calls: { isLinked: number; claim: number };
} {
  const calls = { isLinked: 0, claim: 0 };
  return {
    calls,
    client: {
      async isLinked(...args) {
        calls.isLinked += 1;
        return overrides.isLinked ? overrides.isLinked(...args) : false;
      },
      async claim(...args) {
        calls.claim += 1;
        return overrides.claim
          ? overrides.claim(...args)
          : { ok: false, displayName: null };
      },
    },
  };
}

function gated(
  client: LinePairingClient,
  dmPolicy: "paired" | "open",
  seen: string[],
  now?: () => number,
): ChannelHandlers {
  const inner: ChannelHandlers = {
    onDirectMessage: async (_thread, message) => {
      seen.push(message.text);
    },
  };
  return withLinePairingGate(inner, { agentSlug: "agent-a", dmPolicy, client, now });
}

const run = async (handlers: ChannelHandlers, thread: HandlerThread, message: HandlerMessage) => {
  const handler = handlers.onDirectMessage;
  assert.ok(typeof handler === "function");
  await handler(thread, message, async () => {
    throw new Error("default pipeline must not run in these tests");
  }, {} as never);
};

describe("withLinePairingGate", () => {
  beforeEach(() => clearLineLinkCache());

  it("open policy passes everything through untouched", async () => {
    const seen: string[] = [];
    const { client, calls } = stubClient();
    const handlers = gated(client, "open", seen);
    await run(handlers, fakeThread([]), fakeMessage("hi"));
    assert.deepEqual(seen, ["hi"]);
    assert.equal(calls.isLinked, 0);
  });

  it("paired policy lets a linked sender through", async () => {
    const seen: string[] = [];
    const { client } = stubClient({ isLinked: async () => true });
    const handlers = gated(client, "paired", seen);
    await run(handlers, fakeThread([]), fakeMessage("hi"));
    assert.deepEqual(seen, ["hi"]);
  });

  it("paired policy lets a group mention through: groups answer anyone, with nobody to pair", async () => {
    const seen: string[] = [];
    const posts: unknown[] = [];
    const { client, calls } = stubClient();
    const handlers = gated(client, "paired", seen);
    const group = { ...fakeThread(posts), id: `line:C${"a".repeat(32)}`, isDM: false } as unknown as HandlerThread;
    await run(handlers, group, fakeMessage("what time is lunch?"));
    assert.deepEqual(seen, ["what time is lunch?"]);
    assert.deepEqual(posts, []);
    assert.equal(calls.isLinked, 0);
  });

  it("paired policy prompts an unlinked sender and never invokes the agent", async () => {
    const seen: string[] = [];
    const posts: unknown[] = [];
    const { client } = stubClient();
    const handlers = gated(client, "paired", seen);
    await run(handlers, fakeThread(posts), fakeMessage("hello agent"));
    assert.deepEqual(seen, []);
    assert.equal(posts.length, 1);
    assert.match(String(posts[0]), /pairing code/i);
  });

  it("claims a valid 6-digit code and confirms with the member name", async () => {
    const seen: string[] = [];
    const posts: unknown[] = [];
    const { client, calls } = stubClient({
      claim: async (code) => ({ ok: code === "123456", displayName: "Wei" }),
    });
    const handlers = gated(client, "paired", seen);
    await run(handlers, fakeThread(posts), fakeMessage("123456"));
    assert.equal(calls.claim, 1);
    assert.deepEqual(seen, []); // the code itself never reaches the agent
    assert.match(String(posts[0]), /Linked to Wei/);

    // The successful claim primes the cache: the next message flows through
    // without another link lookup.
    await run(handlers, fakeThread(posts), fakeMessage("now we talk"));
    assert.deepEqual(seen, ["now we talk"]);
    assert.equal(calls.isLinked, 1); // only the pre-claim check
  });

  it("rejects an invalid code in-chat", async () => {
    const seen: string[] = [];
    const posts: unknown[] = [];
    const { client } = stubClient();
    const handlers = gated(client, "paired", seen);
    await run(handlers, fakeThread(posts), fakeMessage("000000"));
    assert.deepEqual(seen, []);
    assert.match(String(posts[0]), /invalid|expired/i);
  });

  it("stops checking codes after five wrong ones from a sender, until the window passes", async () => {
    let time = 1_000_000;
    const { client, calls } = stubClient();
    const posts: unknown[] = [];
    const handlers = gated(client, "paired", [], () => time);
    const send = async (text: string) => {
      await (handlers.onDirectMessage as ChannelHandler)(fakeThread(posts), fakeMessage(text), async () => {}, {} as never);
    };
    for (let i = 0; i < 5; i += 1) await send(`00000${i}`);
    assert.equal(calls.claim, 5);
    await send("123456");
    await send("654321");
    assert.equal(calls.claim, 5, "the sixth and seventh codes were not checked");
    assert.match(String(posts.at(-1)), /Too many wrong codes/);

    time += 10 * 60 * 1000 + 1;
    await send("123456");
    assert.equal(calls.claim, 6, "checked again once the window has passed");
  });

  it("stops checking codes for an agent after twenty wrong ones across senders", async () => {
    const { client, calls } = stubClient();
    const posts: unknown[] = [];
    const handlers = gated(client, "paired", [], () => 2_000_000);
    const sendAs = async (userId: string, text: string) => {
      const message = { ...fakeMessage(text), author: { userId, userName: userId, fullName: userId, isBot: false, isMe: false } };
      await (handlers.onDirectMessage as ChannelHandler)(fakeThread(posts), message as never, async () => {}, {} as never);
    };
    for (let i = 0; i < 20; i += 1) await sendAs(`U-many-${i}`, "111111");
    assert.equal(calls.claim, 20);
    await sendAs("U-someone-new", "222222");
    assert.equal(calls.claim, 20, "a new sender's code is not checked either");
    assert.match(String(posts.at(-1)), /Too many wrong codes/);
  });

  it("a failed call to the control plane does not count as a wrong code", async () => {
    const { client, calls } = stubClient({
      claim: async () => {
        throw new Error("network");
      },
    });
    const posts: unknown[] = [];
    const handlers = gated(client, "paired", [], () => 3_000_000);
    for (let i = 0; i < 8; i += 1) {
      await (handlers.onDirectMessage as ChannelHandler)(fakeThread(posts), fakeMessage("123456"), async () => {}, {} as never);
    }
    assert.equal(calls.claim, 8);
    assert.doesNotMatch(String(posts.at(-1)), /Too many wrong codes/);
  });

  it("caches positive link checks and re-checks negatives after their TTL", async () => {
    const seen: string[] = [];
    let linked = false;
    const { client, calls } = stubClient({ isLinked: async () => linked });
    let clock = 1_000_000;
    const handlers = gated(client, "paired", seen, () => clock);

    await run(handlers, fakeThread([]), fakeMessage("first")); // negative, cached
    await run(handlers, fakeThread([]), fakeMessage("second")); // within negative TTL
    assert.equal(calls.isLinked, 1);

    linked = true;
    clock += 31_000; // past the 30s negative TTL
    await run(handlers, fakeThread([]), fakeMessage("third"));
    assert.equal(calls.isLinked, 2);
    assert.deepEqual(seen, ["third"]);

    await run(handlers, fakeThread([]), fakeMessage("fourth")); // positive cache
    assert.equal(calls.isLinked, 2);
  });
});

describe("combineChannelHandlers", () => {
  const threadFor = (platform: string): HandlerThread =>
    ({ id: `${platform}:t`, adapter: { name: platform } }) as unknown as HandlerThread;

  it("routes each thread to its platform's handler", async () => {
    const hits: string[] = [];
    const handlers = combineChannelHandlers({
      lark: { onDirectMessage: async () => void hits.push("lark") },
      line: { onDirectMessage: async () => void hits.push("line") },
    });
    const handler = handlers.onDirectMessage;
    assert.ok(typeof handler === "function");
    await handler(threadFor("line"), fakeMessage("x"), async () => void hits.push("default"), {} as never);
    await handler(threadFor("lark"), fakeMessage("x"), async () => void hits.push("default"), {} as never);
    assert.deepEqual(hits, ["line", "lark"]);
  });

  it("falls back to the default pipeline for unknown platforms", async () => {
    const hits: string[] = [];
    const handlers = combineChannelHandlers({
      line: { onDirectMessage: async () => void hits.push("line") },
    });
    const handler = handlers.onDirectMessage;
    assert.ok(typeof handler === "function");
    await handler(threadFor("teams"), fakeMessage("x"), async () => void hits.push("default"), {} as never);
    assert.deepEqual(hits, ["default"]);
  });

  it("routes a button press to its platform, and leaves the rest to core", async () => {
    const hits: string[] = [];
    const handlers = combineChannelHandlers({
      slack: { onAction: async () => void hits.push("slack") },
    });
    const handler = handlers.onAction;
    assert.ok(typeof handler === "function");
    const pressOn = (platform: string) => ({ actionId: "x", adapter: { name: platform } }) as never;
    await handler(pressOn("slack"), async () => void hits.push("default"), {} as never);
    await handler(pressOn("teams"), async () => void hits.push("default"), {} as never);
    assert.deepEqual(hits, ["slack", "default"]);
  });

  it("respects an explicit `false` (disabled) platform handler", async () => {
    const hits: string[] = [];
    const handlers = combineChannelHandlers({
      line: { onDirectMessage: false },
    });
    const handler = handlers.onDirectMessage;
    assert.ok(typeof handler === "function");
    await handler(threadFor("line"), fakeMessage("x"), async () => void hits.push("default"), {} as never);
    assert.deepEqual(hits, []);
  });
});
