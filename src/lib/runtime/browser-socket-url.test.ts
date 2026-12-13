import assert from "node:assert/strict";
import { test } from "node:test";

import { browserSocketUrl } from "./browser-socket-url";

test("a full socket address comes back as it is", () => {
  const page = { protocol: "https:", host: "www.agent-os.sh" };
  assert.equal(browserSocketUrl("wss://computer.example.com/terminal", page), "wss://computer.example.com/terminal");
  assert.equal(browserSocketUrl("ws://127.0.0.1:8190/terminal", page), "ws://127.0.0.1:8190/terminal");
});

test("with no page to go by (outside a browser) the address comes back as it is", () => {
  assert.equal(browserSocketUrl("/_agent-computer/terminal", undefined), "/_agent-computer/terminal");
});

test("a path is on the page's own host, ws for http and wss for https", () => {
  assert.equal(
    browserSocketUrl("/_agent-computer/terminal", { protocol: "http:", host: "127.0.0.1:3110" }),
    "ws://127.0.0.1:3110/_agent-computer/terminal",
  );
  assert.equal(
    browserSocketUrl("/_agent-computer/browser/takeover", { protocol: "https:", host: "my-mac.example.test" }),
    "wss://my-mac.example.test/_agent-computer/browser/takeover",
  );
});
