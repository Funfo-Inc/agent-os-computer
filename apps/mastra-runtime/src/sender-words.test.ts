import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { noteSenderWords, normalizeWords, resetSenderWordsForTests, senderSaid } from "./sender-words.js";

const base = { agentSlug: "guide", platform: "lark", senderId: "ou_alice" };
beforeEach(() => resetSenderWordsForTests());

test("a quote matches what the sender wrote, however the model punctuates it", () => {
  noteSenderWords({ ...base, text: "ありがとう！このレポート、取引先にも見せたいので公開してください。" });
  for (const quote of ["公開してください", "「公開してください」", "取引先にも見せたいので公開して", "公開して。"]) {
    assert.equal(senderSaid({ ...base, quote }), "yes", quote);
  }
  noteSenderWords({ ...base, text: "Can you make it PUBLIC so my client can see it?" });
  assert.equal(senderSaid({ ...base, quote: "\"make it public\"" }), "yes");
  assert.equal(normalizeWords("Ｍａｋｅ　ｉｔ public!"), "makeitpublic");
});

test("words the sender never wrote don't count, nor words written to another agent or by someone else", () => {
  noteSenderWords({ ...base, text: "今月の売上をまとめて" });
  assert.equal(senderSaid({ ...base, quote: "公開して" }), "not_found");
  noteSenderWords({ ...base, agentSlug: "other-agent", text: "公開して" });
  assert.equal(senderSaid({ ...base, quote: "公開して" }), "not_found");
  noteSenderWords({ ...base, senderId: "ou_bob", text: "公開して" });
  assert.equal(senderSaid({ ...base, quote: "公開して" }), "not_found");
  noteSenderWords({ ...base, platform: "slack", text: "公開して" });
  assert.equal(senderSaid({ ...base, quote: "公開して" }), "not_found");
  assert.equal(senderSaid({ ...base, senderId: null, quote: "公開して" }), "not_found");
});

test("a bare yes proves nothing, and old words expire after an hour", () => {
  const at = Date.parse("2026-11-02T00:00:00Z");
  noteSenderWords({ ...base, text: "はい", at });
  assert.equal(senderSaid({ ...base, quote: "はい", now: at }), "too_short");
  assert.equal(senderSaid({ ...base, quote: " ok ", now: at }), "too_short");
  noteSenderWords({ ...base, text: "公開でお願いします", at });
  assert.equal(senderSaid({ ...base, quote: "公開でお願い", now: at + 59 * 60_000 }), "yes");
  assert.equal(senderSaid({ ...base, quote: "公開でお願い", now: at + 61 * 60_000 }), "not_found");
});

test("only the sender's last twenty messages are kept", () => {
  noteSenderWords({ ...base, text: "公開してください" });
  for (let i = 0; i < 20; i++) noteSenderWords({ ...base, text: `message ${i}` });
  assert.equal(senderSaid({ ...base, quote: "公開してください" }), "not_found");
  assert.equal(senderSaid({ ...base, quote: "message 19" }), "yes");
});
