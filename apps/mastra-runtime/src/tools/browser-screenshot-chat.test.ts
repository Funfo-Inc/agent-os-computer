import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";

import { __resetTurnScreenshots, latestTurnScreenshot } from "../chat-files.js";
import { channelTurnKey } from "../reply-buttons.js";
import { withOffloadedScreenshot } from "./browser.js";

// No APP_URL: the upload for the web app is skipped, so the inline result stays.
const saved = { TENANT_ID: process.env.TENANT_ID, FUNFO_GATEWAY_SECRET: process.env.FUNFO_GATEWAY_SECRET, APP_URL: process.env.APP_URL };
before(() => {
  process.env.TENANT_ID = "11111111-2222-4333-8444-555555555555";
  process.env.FUNFO_GATEWAY_SECRET = "test-only-secret";
  delete process.env.APP_URL;
});
after(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});
beforeEach(() => __resetTurnScreenshots());

const png = Buffer.from("PNGBYTES");
const provider = {
  id: "browser_screenshot",
  execute: async () => ({ base64: png.toString("base64"), url: "https://item.rakuten.co.jp/x/", title: "商品" }),
  toModelOutput: () => ({ type: "content", value: [{ type: "media", data: "…" }] }),
};
const wrapped = withOffloadedScreenshot(provider as never) as unknown as {
  execute: (input: unknown, context: unknown) => Promise<Record<string, unknown>>;
  toModelOutput: (output: unknown) => { value: { type: string; text?: string }[] };
};
const turn = (platform: string) => {
  const values: Record<string, unknown> = {
    channel: { platform, threadId: `${platform}:buyer`, messageId: "m1", isDM: true, userId: "buyer" },
  };
  return { requestContext: { get: (key: string) => values[key] } };
};

test("on WeChat the screenshot is kept for chat_send_file, and the agent is told the person can't see it yet", async () => {
  const context = turn("wechat");
  const result = await wrapped.execute({}, context);
  assert.equal(result.chatApp, "WeChat");
  assert.deepEqual(latestTurnScreenshot(channelTurnKey(context.requestContext)!)?.bytes, png);
  const text = wrapped.toModelOutput(result).value[0]!.text!;
  assert.match(text, /can't see it in WeChat/);
  assert.match(text, /chat_send_file/);
  assert.doesNotMatch(text, /displayed to the user/);
});

test("elsewhere nothing is kept and the result is unchanged", async () => {
  for (const context of [turn("lark"), { requestContext: { get: () => undefined } }]) {
    const result = await wrapped.execute({}, context);
    assert.equal(result.chatApp, undefined);
    assert.equal(result.base64, png.toString("base64"));
  }
  assert.equal(latestTurnScreenshot(channelTurnKey(turn("lark").requestContext)!), null);
});
