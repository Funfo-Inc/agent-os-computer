import assert from "node:assert/strict";
import { test } from "node:test";

import {
  composeTakeoverHandbackMessage,
  parseTakeoverHandbackMessage,
} from "./browser-takeover-message";

test("round-trips url + title, and the agent-facing text names the next step", () => {
  const message = composeTakeoverHandbackMessage({
    url: "https://jp.mercari.com/mypage",
    title: "マイページ — メルカリ",
  });
  assert.match(message, /^\[Browser handed back at https:\/\/jp\.mercari\.com\/mypage/);
  assert.match(message, /browser_snapshot/);
  assert.deepEqual(parseTakeoverHandbackMessage(message), {
    url: "https://jp.mercari.com/mypage",
    title: "マイページ — メルカリ",
  });
});

test("a title containing the separator still parses (first occurrence splits)", () => {
  const message = composeTakeoverHandbackMessage({
    url: "https://example.test/a",
    title: "Home — Dashboard — Acme",
  });
  assert.deepEqual(parseTakeoverHandbackMessage(message), {
    url: "https://example.test/a",
    title: "Home — Dashboard — Acme",
  });
});

test("no title, and no url at all, both round-trip", () => {
  const untitled = composeTakeoverHandbackMessage({ url: "https://example.test/b", title: null });
  assert.deepEqual(parseTakeoverHandbackMessage(untitled), { url: "https://example.test/b", title: null });
  const nowhere = composeTakeoverHandbackMessage({ url: "", title: "ignored" });
  assert.deepEqual(parseTakeoverHandbackMessage(nowhere), { url: "", title: null });
});

test("ordinary messages are not mistaken for a hand-back", () => {
  for (const text of ["", "hello", "[Browser handed back", "[Saved sign-in: acme. Continue with browser_fill_secret.]"]) {
    assert.equal(parseTakeoverHandbackMessage(text), null, text);
  }
});
