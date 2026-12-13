import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { resetReplyExtras, takeReplyExtras } from "../line-reply-extras";
import { lineReplyButtonsTool } from "./line-reply";

const AGENT = "lin";
const THREAD = "line:U1";

function contextFor(channel: Record<string, unknown> | null) {
  return {
    agent: { agentId: AGENT },
    requestContext: { get: (key: string) => (key === "channel" ? channel : undefined) },
  } as never;
}

async function run(input: unknown, channel: Record<string, unknown> | null = { platform: "line", threadId: THREAD }) {
  const execute = lineReplyButtonsTool.execute as unknown as (i: unknown, c: unknown) => Promise<unknown>;
  return execute(input, contextFor(channel));
}

let originalFetch: typeof fetch;
let validated: unknown[] = [];

beforeEach(() => {
  resetReplyExtras();
  validated = [];
  process.env.LINE_CHANNEL_ACCESS_TOKEN__LIN = "token";
  originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    assert.equal(String(url), "https://api.line.me/v2/bot/message/validate/reply");
    validated.push(JSON.parse(String(init?.body)));
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  delete process.env.LINE_CHANNEL_ACCESS_TOKEN__LIN;
});

describe("line_reply_buttons", () => {
  it("queues buttons and a card for the next reply in this chat, checked by LINE first", async () => {
    const result = (await run({
      buttons: [{ label: "Yes" }, { label: "No" }],
      messages: [{ type: "card", text: "Standard plan" }],
    })) as { queued: boolean; buttons: number; messages: number };
    assert.deepEqual([result.queued, result.buttons, result.messages], [true, 2, 1]);
    // LINE checked the card plus a stand-in reply carrying the buttons.
    const probe = (validated[0] as { messages: Array<Record<string, unknown>> }).messages;
    assert.equal(probe.length, 2);
    assert.equal(probe[0]!.type, "flex");
    assert.ok(probe[1]!.quickReply);
    const extras = takeReplyExtras(AGENT, THREAD);
    assert.equal(extras?.messages.length, 1);
    assert.equal(extras?.buttons.length, 2);
  });

  it("only works while answering someone on LINE", async () => {
    await assert.rejects(run({ buttons: [{ label: "Yes" }] }, null), /only works while you are answering someone on LINE/);
    await assert.rejects(
      run({ buttons: [{ label: "Yes" }] }, { platform: "slack", threadId: "slack:C1" }),
      /only works while you are answering someone on LINE/,
    );
    assert.equal(validated.length, 0);
  });

  it("needs something to add", async () => {
    await assert.rejects(run({}), /needs buttons, messages, or both/);
  });

  it("reports what LINE would refuse, and queues nothing", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ message: "The request body has 1 error(s)", details: [{ message: "invalid uri", property: "/messages/0" }] }), {
        status: 400,
      })) as typeof fetch;
    await assert.rejects(run({ messages: [{ type: "image", url: "ftp://nope" }] }), /LINE would refuse this: .*invalid uri/);
    assert.equal(takeReplyExtras(AGENT, THREAD), null);
  });

  it("refuses camera buttons on a card before asking LINE", async () => {
    await assert.rejects(
      run({ messages: [{ type: "card", text: "x", buttons: [{ label: "Cam", ask: "camera" }] }] }),
      /only works on tap buttons/,
    );
    assert.equal(validated.length, 0);
  });
});
