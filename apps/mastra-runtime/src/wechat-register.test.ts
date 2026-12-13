import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";

import type { RuntimeState } from "./agents.js";
import type { RuntimeSecretStore } from "./secrets.js";
import {
  cancelWechatLogin,
  getWechatRegistration,
  startWechatLogin,
  submitWechatVerifyCode,
  type WechatRegistration,
} from "./wechat-register.js";

const deps = { state: {} as RuntimeState, store: {} as RuntimeSecretStore };

/** Stub iLink's login endpoints: a fresh QR per request, scan states from `statuses`. */
function stubLogin(t: TestContext, statuses: Array<(verifyCode: string | null) => string>) {
  let qr = 0;
  let step = 0;
  const sentCodes: Array<string | null> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("get_bot_qrcode")) {
      qr += 1;
      return new Response(JSON.stringify({ qrcode: `q${qr}`, qrcode_img_content: `https://qr.test/${qr}` }));
    }
    const code = url.searchParams.get("verify_code");
    sentCodes.push(code);
    const next = statuses[Math.min(step, statuses.length - 1)]!;
    step += 1;
    return new Response(JSON.stringify({ status: next(code) }));
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  return { sentCodes };
}

async function until(slug: string, done: (reg: WechatRegistration) => boolean): Promise<WechatRegistration> {
  for (let i = 0; i < 200; i += 1) {
    const reg = getWechatRegistration(slug);
    if (reg && done(reg)) return reg;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`timed out: ${JSON.stringify(getWechatRegistration(slug))}`);
}

describe("WeChat QR login", () => {
  it("returns the QR at once, then walks scan → phone number → retry on a wrong number", async (t) => {
    const { sentCodes } = stubLogin(t, [
      () => "scaned",
      (code) => (code ? "need_verifycode" : "need_verifycode"),
    ]);
    t.after(() => cancelWechatLogin("code-agent"));

    const first = await startWechatLogin(deps, "code-agent");
    assert.equal(first.status, "awaiting_scan");
    assert.equal(first.qrUrl, "https://qr.test/1");

    await until("code-agent", (reg) => reg.status === "needs_code");
    assert.equal(submitWechatVerifyCode("code-agent", "4821"), true);
    // WeChat asks again after we sent a number: it was wrong.
    const rejected = await until("code-agent", (reg) => reg.status === "needs_code" && reg.codeRejected === true);
    assert.equal(rejected.codeRejected, true);
    assert.ok(sentCodes.includes("4821"));
  });

  it("refuses a number when nothing is waiting for one", () => {
    assert.equal(submitWechatVerifyCode("nobody", "1234"), false);
  });

  it("issues a fresh QR on expiry, and gives up after three", async (t) => {
    stubLogin(t, [() => "expired"]);
    t.after(() => cancelWechatLogin("expiry-agent"));
    await startWechatLogin(deps, "expiry-agent");
    const refreshed = await until("expiry-agent", (reg) => reg.qrUrl === "https://qr.test/2");
    assert.equal(refreshed.status, "awaiting_scan");
    const failed = await until("expiry-agent", (reg) => reg.status === "error");
    assert.match(failed.error ?? "", /expired/);
    assert.equal(failed.qrUrl, undefined);
  });
});
