import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";

import {
  decryptAesEcb,
  downloadMedia,
  encryptAesEcb,
  parseAesKey,
  parseIlinkJson,
  sendMessage,
  uploadMedia,
} from "./wechat-ilink.js";

describe("parseIlinkJson", () => {
  it("keeps 64-bit message ids exact instead of rounding them", () => {
    const raw = '{"msgs":[{"message_id": 7351234567890123456,"item_list":[{"msg_id":9007199254740993}]}]}';
    const parsed = parseIlinkJson<{ msgs: Array<{ message_id: string; item_list: Array<{ msg_id: string }> }> }>(raw);
    assert.equal(parsed.msgs[0]!.message_id, "7351234567890123456");
    assert.equal(parsed.msgs[0]!.item_list[0]!.msg_id, "9007199254740993");
  });

  it("leaves other numbers and id-looking text inside strings alone", () => {
    const raw = '{"ret":0,"text":"\\"message_id\\": 5","longpolling_timeout_ms":35000}';
    const parsed = parseIlinkJson<{ ret: number; text: string; longpolling_timeout_ms: number }>(raw);
    assert.equal(parsed.ret, 0);
    assert.equal(parsed.text, '"message_id": 5');
    assert.equal(parsed.longpolling_timeout_ms, 35000);
  });
});

describe("media keys and AES-128-ECB", () => {
  const key = randomBytes(16);

  it("accepts a key as base64 of raw bytes or base64 of its hex spelling", () => {
    assert.deepEqual(parseAesKey(key.toString("base64")), key);
    assert.deepEqual(parseAesKey(Buffer.from(key.toString("hex")).toString("base64")), key);
    assert.throws(() => parseAesKey(Buffer.from("short").toString("base64")));
  });

  it("round-trips bytes", () => {
    const bytes = Buffer.from("a photo, more or less");
    assert.deepEqual(decryptAesEcb(encryptAesEcb(bytes, key), key), bytes);
  });
});

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

function stubFetch(t: TestContext, respond: (url: string, call: Call) => Response): Call[] {
  const calls: Call[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const raw = init?.body;
    const call: Call = {
      url,
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof raw === "string" ? JSON.parse(raw) : raw,
    };
    calls.push(call);
    return respond(url, call);
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  return calls;
}

const account = { token: "bot-token", baseUrl: "https://ilinkai.weixin.qq.com" };

describe("sendMessage", () => {
  it("sends one bot message carrying the context token, authenticated as the bot", async (t) => {
    const calls = stubFetch(t, () => new Response('{"ret":0,"message_id":12345678901234567890}'));
    const id = await sendMessage(account, {
      to: "user@im.wechat",
      contextToken: "ctx-1",
      items: [{ type: 1, text_item: { text: "hi" } }],
    });
    assert.equal(id, "12345678901234567890");
    assert.equal(calls[0]!.url, "https://ilinkai.weixin.qq.com/ilink/bot/sendmessage");
    assert.equal(calls[0]!.headers.Authorization, "Bearer bot-token");
    assert.equal(calls[0]!.headers.AuthorizationType, "ilink_bot_token");
    const msg = (calls[0]!.body as { msg: Record<string, unknown> }).msg;
    assert.equal(msg.to_user_id, "user@im.wechat");
    assert.equal(msg.context_token, "ctx-1");
    assert.equal(msg.message_type, 2);
    assert.equal(msg.message_state, 2);
  });

  it("surfaces a non-zero ret as an error", async (t) => {
    stubFetch(t, () => new Response('{"ret":-2,"errmsg":"context expired"}'));
    await assert.rejects(
      () => sendMessage(account, { to: "u", contextToken: "c", items: [] }),
      /context expired/,
    );
  });
});

describe("media over the CDN", () => {
  it("uploads ciphertext and returns a reference the recipient can decrypt", async (t) => {
    const bytes = Buffer.from("report.pdf contents");
    let uploaded: Buffer | null = null;
    let sentKeyHex = "";
    stubFetch(t, (url, call) => {
      if (url.endsWith("/ilink/bot/getuploadurl")) {
        sentKeyHex = (call.body as { aeskey: string }).aeskey;
        return new Response('{"upload_param":"up-param"}');
      }
      uploaded = Buffer.from(call.body as Uint8Array);
      return new Response("", { status: 200, headers: { "x-encrypted-param": "down-param" } });
    });
    const result = await uploadMedia(account, { bytes, toUserId: "u", mediaType: 3 });
    assert.equal(result.media.encrypt_query_param, "down-param");
    assert.equal(result.rawSize, bytes.length);
    assert.equal(result.cipherSize, uploaded!.length);
    // The advertised key decrypts what went up.
    assert.deepEqual(decryptAesEcb(uploaded!, parseAesKey(result.media.aes_key!)), bytes);
    assert.equal(Buffer.from(sentKeyHex, "hex").length, 16);
  });

  it("downloads and decrypts with an image's hex key", async (t) => {
    const key = randomBytes(16);
    const plain = Buffer.from([0xff, 0xd8, 0xff, 0x00]);
    stubFetch(t, () => new Response(new Uint8Array(encryptAesEcb(plain, key))));
    const bytes = await downloadMedia(
      { encrypt_query_param: "q" },
      { hexKey: key.toString("hex"), maxBytes: 1024 },
    );
    assert.deepEqual(bytes, plain);
  });
});
