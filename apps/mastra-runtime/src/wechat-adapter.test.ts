import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";

import type { ChatInstance, Message } from "chat";

import {
  createWechatAdapter,
  getWechatConnectError,
  inboundText,
  wechatSecretKeys,
} from "./wechat-adapter.js";
import type { IlinkMessage } from "./wechat-ilink.js";

const OWNER = "owner@im.wechat";
const KEYS = wechatSecretKeys("test");

function setup(t: TestContext) {
  const dir = mkdtempSync(path.join(tmpdir(), "wechat-adapter-"));
  process.env[KEYS.botToken] = "bot-token";
  process.env[KEYS.ownerId] = OWNER;
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env[KEYS.botToken];
    delete process.env[KEYS.ownerId];
  });
  const stateFile = path.join(dir, "test.json");
  const make = () =>
    createWechatAdapter({
      agentSlug: "test",
      envKeys: { botToken: KEYS.botToken, ownerId: KEYS.ownerId, baseUrl: KEYS.baseUrl },
      userName: "Test Agent",
      stateFile,
    });
  return { stateFile, make };
}

async function withChat(adapter: ReturnType<ReturnType<typeof setup>["make"]>) {
  const processed: Array<{ threadId: string; message: Message }> = [];
  await adapter.initialize({
    async processMessage(_adapter: unknown, threadId: string, message: Message) {
      processed.push({ threadId, message });
    },
  } as unknown as ChatInstance);
  return processed;
}

function inbound(overrides: Partial<IlinkMessage> = {}): IlinkMessage {
  return {
    message_id: "m1",
    from_user_id: OWNER,
    message_type: 1,
    context_token: "ctx-1",
    create_time_ms: 1_760_000_000_000,
    item_list: [{ type: 1, text_item: { text: "hello agent" } }],
    ...overrides,
  };
}

describe("startTyping", () => {
  it("doesn't start again when a run ends: core's empty status means clear", async (t) => {
    const { make } = setup(t);
    const adapter = make();
    let requests = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      requests += 1;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    t.after(() => {
      globalThis.fetch = originalFetch;
    });
    await adapter.startTyping(adapter.encodeThreadId({ userId: OWNER }), "");
    assert.equal(requests, 0);
  });
});

describe("inboundText", () => {
  it("uses WeChat's transcript for voice notes and marks quotes", () => {
    assert.equal(
      inboundText([
        { type: 1, text_item: { text: "see below" }, ref_msg: { title: "earlier reply" } },
        { type: 3, voice_item: { text: "call me at five" } },
      ]),
      "[replying to: earlier reply]\nsee below\n[voice message] call me at five",
    );
    assert.match(inboundText([{ type: 3, voice_item: {} }]), /no transcript/);
  });
});

describe("receive", () => {
  it("feeds the connected WeChat user's message into the pipeline", async (t) => {
    const adapter = setup(t).make();
    const processed = await withChat(adapter);
    await adapter.receive(inbound());
    assert.equal(processed.length, 1);
    assert.equal(processed[0]!.threadId, `wechat:${OWNER}`);
    assert.equal(processed[0]!.message.text, "hello agent");
  });

  it("drops strangers, the bot's own echoes, group messages and redeliveries", async (t) => {
    const adapter = setup(t).make();
    const processed = await withChat(adapter);
    const originalWarn = console.warn;
    console.warn = () => {};
    t.after(() => {
      console.warn = originalWarn;
    });
    await adapter.receive(inbound({ message_id: "a", from_user_id: "stranger@im.wechat" }));
    await adapter.receive(inbound({ message_id: "b", message_type: 2 }));
    await adapter.receive(inbound({ message_id: "c", group_id: "g1" }));
    await adapter.receive(inbound({ message_id: "d" }));
    await adapter.receive(inbound({ message_id: "d" }));
    assert.equal(processed.length, 1);
  });

  it("keeps the reply token on the volume, so a restarted agent can still answer", async (t) => {
    const env = setup(t);
    const first = env.make();
    await withChat(first);
    await first.receive(inbound({ context_token: "ctx-live" }));
    const saved = JSON.parse(readFileSync(env.stateFile, "utf8")) as {
      contextTokens: Record<string, { token: string }>;
    };
    assert.equal(saved.contextTokens[OWNER]!.token, "ctx-live");

    const calls: unknown[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      calls.push(JSON.parse(String(init?.body)));
      return new Response('{"ret":0,"message_id":1}');
    }) as typeof fetch;
    t.after(() => {
      globalThis.fetch = original;
    });
    const restarted = env.make();
    await restarted.postMessage(`wechat:${OWNER}`, { markdown: "**Done.** All set." });
    const msg = (calls[0] as { msg: { context_token: string; item_list: Array<{ text_item: { text: string } }> } }).msg;
    assert.equal(msg.context_token, "ctx-live");
    assert.equal(msg.item_list[0]!.text_item.text, "Done. All set.");
  });

  it("explains instead of sending when there is no reply token", async (t) => {
    const adapter = setup(t).make();
    await assert.rejects(() => adapter.postMessage(`wechat:${OWNER}`, "hi"), /within 24 hours/);
  });
});

describe("listener lifecycle", () => {
  it("records a stale token for the card and stops polling on disconnect", async (t) => {
    const adapter = setup(t).make();
    await withChat(adapter);
    let polls = 0;
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => {
      if (String(input).endsWith("getupdates")) {
        polls += 1;
        return new Response('{"ret":-14,"errcode":-14,"errmsg":"session expired"}');
      }
      return new Response('{"ret":0}');
    }) as typeof fetch;
    t.after(() => {
      globalThis.fetch = original;
    });

    let session: Promise<unknown> = Promise.resolve();
    await adapter.startGatewayListener({ waitUntil: (task) => void (session = task) }, 60_000);
    while (polls === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.match(getWechatConnectError("test") ?? "", /scan the QR code again/);

    await adapter.disconnect();
    await session; // the hour-long stale-token pause ends at once
    assert.equal(polls, 1);

    // Core's reconnect loop starting it again must not reach WeChat.
    let parked: Promise<unknown> = Promise.resolve();
    await adapter.startGatewayListener({ waitUntil: (task) => void (parked = task) });
    const outcome = await Promise.race([
      parked.then(() => "settled"),
      new Promise((resolve) => setTimeout(() => resolve("pending"), 20)),
    ]);
    assert.equal(outcome, "pending");
    assert.equal(polls, 1);
  });
});
