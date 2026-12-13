import assert from "node:assert/strict";
import { test } from "node:test";

import { oauthRefusalPage, oauthResultPage } from "./callback-rules";
import { onOAuthPopupResult, type OAuthPopupResult } from "./popup-result";

// The app page: only what the listener touches.
function appPage(origin: string) {
  const page = Object.assign(new EventTarget(), { location: { origin } });
  const before = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { value: page, configurable: true, writable: true });
  return {
    page,
    restore: () => {
      if (before) Object.defineProperty(globalThis, "window", before);
      else delete (globalThis as { window?: unknown }).window;
    },
  };
}

/** Run a callback page's script as the sign-in window would, with the opener it was given. */
async function runPageScript(page: Response, opener: { postMessage: (data: unknown, target: string) => void } | null) {
  const script = /<script>([\s\S]*?)<\/script>/.exec(await page.text())?.[1];
  assert.ok(script, "the page has a script");
  const channels: BroadcastChannel[] = [];
  class TrackedChannel extends BroadcastChannel {
    constructor(name: string) {
      super(name);
      channels.push(this);
    }
  }
  new Function("window", "BroadcastChannel", "setTimeout", script)({ opener, close() {} }, TrackedChannel, () => 0);
  // An open channel keeps the test process alive.
  return () => channels.forEach((channel) => channel.close());
}

function nextResult(messageType: string) {
  let stop = () => {};
  const result = new Promise<OAuthPopupResult>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("no result arrived")), 2_000);
    stop = onOAuthPopupResult(messageType, (value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
  return { result, stop: () => stop() };
}

test("a sign-in tab the browser gave no opener still tells the page it finished", async () => {
  const app = appPage("https://app.test");
  const listening = nextResult("agent-os:tiktok-oauth");
  const close = await runPageScript(
    oauthResultPage({ ok: true, title: "TikTok connected", message: "Connected.", messageType: "agent-os:tiktok-oauth" }),
    null,
  );
  try {
    assert.deepEqual(await listening.result, { ok: true, sameOrigin: true });
  } finally {
    listening.stop();
    close();
    app.restore();
  }
});

test("a refusal reaches the page the same way, as a failure", async () => {
  const app = appPage("https://app.test");
  const listening = nextResult("funfo:gws-oauth");
  const close = await runPageScript(
    oauthRefusalPage({ title: "Expired", message: "This link has expired.", messageType: "funfo:gws-oauth", close: "Close" }),
    null,
  );
  try {
    assert.deepEqual(await listening.result, { ok: false, sameOrigin: true });
  } finally {
    listening.stop();
    close();
    app.restore();
  }
});

test("the window that opened the sign-in is still told directly", async () => {
  const sent: unknown[] = [];
  const close = await runPageScript(
    oauthResultPage({ ok: true, title: "GitHub connected", message: "Connected.", messageType: "funfo:github-oauth" }),
    { postMessage: (data, target) => sent.push([data, target]) },
  );
  close();
  assert.deepEqual(sent, [[{ type: "funfo:github-oauth", ok: true }, "*"]]);
});

test("an opener message says whether it came from this host, and other messages are ignored", () => {
  const app = appPage("https://app.test");
  const seen: OAuthPopupResult[] = [];
  const stop = onOAuthPopupResult(["funfo:mcp-oauth", "funfo:oauth"], (result) => seen.push(result));
  const post = (data: unknown, origin: string) => app.page.dispatchEvent(new MessageEvent("message", { data, origin }));
  try {
    post({ type: "funfo:mcp-oauth", ok: true }, "https://app.test");
    post({ type: "funfo:oauth", ok: false }, "https://www.agent-os.sh");
    post({ type: "agent-os:tiktok-oauth", ok: true }, "https://app.test");
    post("not a result", "https://app.test");
    post(null, "https://app.test");
    assert.deepEqual(seen, [
      { ok: true, sameOrigin: true },
      { ok: false, sameOrigin: false },
    ]);
    stop();
    post({ type: "funfo:mcp-oauth", ok: true }, "https://app.test");
    assert.equal(seen.length, 2, "nothing arrives after unsubscribing");
  } finally {
    stop();
    app.restore();
  }
});
