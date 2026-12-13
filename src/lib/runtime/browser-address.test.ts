import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { runtimeSocketUrl } from "./browser-address";

afterEach(() => {
  delete process.env.LOCAL_RUNTIME_BROWSER_URL;
  delete process.env.NEXT_PUBLIC_LOCAL_FRONT_DOOR;
});

test("a socket is at the agent computer's own address, as ws or wss", () => {
  assert.equal(runtimeSocketUrl("https://computer.example.com/", "/terminal"), "wss://computer.example.com/terminal");
  assert.equal(runtimeSocketUrl("http://127.0.0.1:8181", "/voice/web/stream"), "ws://127.0.0.1:8181/voice/web/stream");
});

test("a Mac web image from before the front door uses the address the VM tool names", () => {
  process.env.LOCAL_RUNTIME_BROWSER_URL = "http://127.0.0.1:8190";
  assert.equal(runtimeSocketUrl("http://127.0.0.1:8080", "/browser/takeover"), "ws://127.0.0.1:8190/browser/takeover");
});

test("behind the front door it is a path on the page's own address", () => {
  process.env.NEXT_PUBLIC_LOCAL_FRONT_DOOR = "1";
  // Still set by the VM tool, for older web images; the front door wins.
  process.env.LOCAL_RUNTIME_BROWSER_URL = "http://127.0.0.1:8190";
  assert.equal(runtimeSocketUrl("http://127.0.0.1:8080", "/terminal"), "/_agent-computer/terminal");
  assert.equal(runtimeSocketUrl("http://127.0.0.1:8080", "/browser/takeover"), "/_agent-computer/browser/takeover");
  assert.equal(runtimeSocketUrl("http://127.0.0.1:8080", "/voice/web/stream"), "/_agent-computer/voice/web/stream");
});
