import assert from "node:assert/strict";
import { test } from "node:test";

import { composeSigninSavedMessage } from "@/lib/connections/browser-signin-message";
import { composeConnectionConnectedMessage } from "@/lib/connections/connection-connected-message";
import {
  AGENT_INTRO_TAG,
  AGENT_MENTION_TAG,
  CALL_HAND_OFF_TAG,
  DOCK_REPLY_TAG,
  wrapTemplateBlock,
} from "./slash-command-templates";
import { userMessageCopyText } from "./user-message-copy";

test("copies a plain message as written, line breaks kept", () => {
  const message = "タイトル: Create the daily Lark message summary\n\n説明:\nRun this daily routine.";
  assert.equal(userMessageCopyText(`  ${message}\n`), message);
});

test("drops the @mention handoff block but keeps the typed @Name", () => {
  const typed = "@Ken can you check the invoice?";
  const sent = `${typed}\n\n${wrapTemplateBlock(AGENT_MENTION_TAG, "Hand this to ken with agent_run.")}`;
  assert.equal(userMessageCopyText(sent), typed);
});

test("a slash command copies as /command followed by the typed text", () => {
  const sent = `${wrapTemplateBlock("create-skill", "Long canned prompt…")}\n\nOne for weekly reports`;
  assert.equal(userMessageCopyText(sent), "/create-skill One for weekly reports");
  assert.equal(
    userMessageCopyText(wrapTemplateBlock("create-skill", "Long canned prompt…")),
    "/create-skill",
  );
});

test("hidden plumbing and call hand-off blocks copy nothing of their own", () => {
  assert.equal(
    userMessageCopyText(`Reply here\n\n${wrapTemplateBlock(DOCK_REPLY_TAG, "Answer in the dock.")}`),
    "Reply here",
  );
  assert.equal(userMessageCopyText(wrapTemplateBlock(AGENT_INTRO_TAG, "Introduce yourself.")), "");
  assert.equal(userMessageCopyText(wrapTemplateBlock(CALL_HAND_OFF_TAG, "Caller asked for…")), "");
});

test("an answer to a question card copies only the answer", () => {
  assert.equal(userMessageCopyText("[Answer: Which store?] Shibuya — open at 10"), "Shibuya — open at 10");
});

test("machine-composed confirmations copy nothing", () => {
  assert.equal(userMessageCopyText(composeSigninSavedMessage({ label: "note", username: "wei" })), "");
  assert.equal(
    userMessageCopyText(
      composeConnectionConnectedMessage({ brand: "Google", lane: "google", account: "a@example.com" }),
    ),
    "",
  );
  assert.equal(userMessageCopyText("   "), "");
});
