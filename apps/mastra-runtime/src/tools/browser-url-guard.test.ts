import assert from "node:assert/strict";
import { test } from "node:test";

import { isWebAddress, WEB_ADDRESSES_ONLY_NOTE } from "./browser-url-guard.js";
import { withWebAddressesOnly } from "./browser.js";

test("web addresses, and text the tool will complete or reject itself, pass", () => {
  for (const url of [
    "https://example.com/a?b=c#d",
    "http://localhost:3000/",
    "HTTPS://EXAMPLE.COM",
    "  https://example.com  ",
    "about:blank",
    "example.com",
    "duckduckgo.com/?q=agent+os",
    "",
    undefined,
    null,
  ]) {
    assert.equal(isWebAddress(url), true, String(url));
  }
});

test("anything that names a non-web scheme is refused", () => {
  for (const url of [
    "file:///home/mastra/data/mastra.db",
    "file:///home/mastra/agents/other/.config/claude-code/token",
    "file:///proc/self/environ",
    "FILE:///etc/passwd",
    "  file:///etc/passwd",
    "fi\tle:///etc/passwd", // the URL parser drops tabs and newlines, as the browser does
    "file://localhost/etc/passwd",
    "view-source:file:///etc/passwd",
    "view-source:https://example.com",
    "chrome://version",
    "chrome://settings",
    "devtools://devtools/bundled/inspector.html",
    "data:text/html,<script>fetch('file:///etc/passwd')</script>",
    "javascript:alert(1)",
    "blob:https://example.com/1234",
    "ftp://example.com/x",
    "about:config",
  ]) {
    assert.equal(isWebAddress(url), false, url);
  }
});

function fakeTool() {
  const calls: unknown[] = [];
  const tool = {
    id: "browser_goto",
    execute: async (input: unknown) => {
      calls.push(input);
      return { success: true };
    },
  };
  return { tool: tool as unknown as Parameters<typeof withWebAddressesOnly>[0], calls };
}

test("a guarded tool never runs for a local address, and runs unchanged for a web one", async () => {
  const { tool, calls } = fakeTool();
  const guarded = withWebAddressesOnly(tool);
  const run = guarded.execute as unknown as (input: unknown, context?: unknown) => Promise<Record<string, unknown>>;

  const refused = await run({ url: "file:///home/mastra/data/mastra.db" });
  assert.equal(refused.success, false);
  assert.equal(refused.note, WEB_ADDRESSES_ONLY_NOTE);
  assert.equal(calls.length, 0, "the browser was never asked");

  assert.deepEqual(await run({ url: "https://example.com" }), { success: true });
  // browser_tabs without an address (list, switch, close) is untouched.
  assert.deepEqual(await run({ action: "list" }), { success: true });
  assert.equal(calls.length, 2);

  // The legacy `{ context: args }` call shape is read the same way.
  const legacy = await run({ context: { url: "chrome://version" } });
  assert.equal(legacy.success, false);
  assert.equal(calls.length, 2);
});
