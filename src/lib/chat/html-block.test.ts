import assert from "node:assert/strict";
import { test } from "node:test";

import {
  SHOW_HTML_BLOCK_MAX_BYTES,
  htmlBlockFromToolArgs,
} from "@/lib/chat/html-block";

// The block renders straight from tool-call arguments the MODEL wrote, so this
// reader is the only gate between a streaming/hostile arg blob and the frame.

test("reads html + title out of a settled call", () => {
  const block = htmlBlockFromToolArgs({
    html: "<div class='card'><h1>Close</h1></div>",
    title: "How the close runs",
  });
  assert.equal(block.state, "ready");
  if (block.state !== "ready") return;
  assert.equal(block.title, "How the close runs");
  assert.match(block.html, /<h1>Close<\/h1>/);
  assert.equal(block.bytes, 38);
});

test("a blank, missing, or non-string html is 'empty', not an error", () => {
  for (const parameters of [{}, null, "still streaming", { html: "" }, { html: "  \n" }, [1]]) {
    assert.equal(htmlBlockFromToolArgs(parameters).state, "empty", JSON.stringify(parameters));
  }
});

test("a non-string html is rejected rather than rendered", () => {
  // `{}` / numbers can only arrive from a malformed call — never render them.
  for (const html of [42, true, {}, []]) {
    assert.equal(htmlBlockFromToolArgs({ html }).state, "rejected");
  }
});

test("plain text with no markup is 'empty' (the agent should answer in prose)", () => {
  assert.equal(
    htmlBlockFromToolArgs({ html: "**Close** happens on the 5th." }).state,
    "empty",
  );
});

test("a document over the byte cap is rejected, not rendered", () => {
  const oversize = `<p>${"x".repeat(SHOW_HTML_BLOCK_MAX_BYTES)}</p>`;
  const block = htmlBlockFromToolArgs({ html: oversize, title: "Big" });
  assert.equal(block.state, "rejected");
  if (block.state !== "rejected") return;
  assert.match(block.reason, /too large/);
  // The title survives so the header still says what the block was about.
  assert.equal(block.title, "Big");
});

test("the cap counts UTF-8 bytes, not characters", () => {
  const multibyte = `<p>${"あ".repeat(Math.ceil(SHOW_HTML_BLOCK_MAX_BYTES / 3))}</p>`;
  assert.ok(multibyte.length < SHOW_HTML_BLOCK_MAX_BYTES);
  assert.equal(htmlBlockFromToolArgs({ html: multibyte }).state, "rejected");
});

test("title is trimmed, truncated, and optional", () => {
  const long = htmlBlockFromToolArgs({ html: "<p>x</p>", title: "t".repeat(500) });
  assert.equal(long.state, "ready");
  if (long.state !== "ready") return;
  assert.equal(long.title?.length, 120);

  const untitled = htmlBlockFromToolArgs({ html: "<p>x</p>", title: "   " });
  assert.equal(untitled.state, "ready");
  if (untitled.state !== "ready") return;
  assert.equal(untitled.title, null);
});
