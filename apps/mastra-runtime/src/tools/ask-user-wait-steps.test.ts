import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ASK_USER_CONTINUE_STEP,
  ASK_USER_DONE_STEP,
  ASK_USER_SYSTEM_PROMPT,
  askUserTool,
} from "./ask-user";
import { GBP_SYSTEM_PROMPT } from "./gbp";
import { LARK_AUTH_SYSTEM_PROMPT } from "./lark-auth";
import { MCP_AUTH_SYSTEM_PROMPT } from "./mcp-auth";
import { SELF_TOOLS_SYSTEM_PROMPT } from "./self-tools";

// Every step that waits on the user must hand them a one-click ask_user
// button. Wording like "wait for them to say they are done" or "ask them to
// send the request again" is what made users type 完了 after a Lark sign-in
// and retype "check today's errors" after a Sentry reconnect (2026-09-28):
// the agent follows the flow's own steps over ask_user's general guidance.
const TYPE_IT_BACK = /\b(says?|tell you when) they\b|ask (the user|them) to send the request again/i;

const SIGN_IN_FLOWS = {
  lark: LARK_AUTH_SYSTEM_PROMPT,
  gbp: GBP_SYSTEM_PROMPT,
  mcp: MCP_AUTH_SYSTEM_PROMPT,
};

for (const [flow, prompt] of Object.entries(SIGN_IN_FLOWS)) {
  test(`${flow} sign-in waits on an ask_user Done button, not a typed reply`, () => {
    assert.match(prompt, /`ask_user` with a single option like "Done"/);
    assert.doesNotMatch(prompt, TYPE_IT_BACK);
  });
}

test("mcp auth offers the request as a button when its tools load next turn", () => {
  assert.match(MCP_AUTH_SYSTEM_PROMPT, /next one[\s\S]*call ask_user with a single option/);
});

test("self_update's next-turn rule offers the request as a button", () => {
  assert.ok(SELF_TOOLS_SYSTEM_PROMPT.includes(ASK_USER_CONTINUE_STEP));
  assert.doesNotMatch(SELF_TOOLS_SYSTEM_PROMPT, TYPE_IT_BACK);
});

test("ask_user names both single-button uses", () => {
  assert.match(ASK_USER_SYSTEM_PROMPT, /DONE — /);
  assert.match(ASK_USER_SYSTEM_PROMPT, /CONTINUE — /);
});

test("the shared wait step names the button and ends the turn", () => {
  assert.match(ASK_USER_DONE_STEP, /^call ask_user with a single option like "Done"/);
  assert.match(ASK_USER_DONE_STEP, /end your turn$/);
});

for (const [flow, prompt] of Object.entries({
  ask_user: ASK_USER_SYSTEM_PROMPT,
  mcp: MCP_AUTH_SYSTEM_PROMPT,
  self_update: SELF_TOOLS_SYSTEM_PROMPT,
})) {
  test(`${flow} continuation summarizes within the label cap and retains the full request`, () => {
    assert.ok(prompt.includes(ASK_USER_CONTINUE_STEP));
    assert.match(prompt, /concise summary of the pending request, at most 120 characters/);
    assert.match(prompt, /resume the full request with all original details and constraints from conversation history/);
    assert.doesNotMatch(prompt, /label IS that request|labeled with (?:the original|their pending|that) request/);
  });
}

test("a long request uses a valid summary label instead of copying the full request", async () => {
  const request = "Check today's Sentry errors for the checkout service, group them by root cause, and tell me which ones started after the latest production deployment.";
  const input = (label: string) => ({
    question: "The connection is ready. Continue?",
    options: [{ label }],
    allow_free_text: false,
  });
  // The original request stays in the conversation; only its button label is
  // shortened. Copying the request verbatim caused validation to reject the card.
  const schema = askUserTool.inputSchema;
  assert.ok(schema);
  const accepts = async (label: string) =>
    !(await schema["~standard"].validate(input(label))).issues;
  assert.ok(request.length > 120);
  assert.equal(await accepts(request), false);
  assert.equal(await accepts("Check today's Sentry errors"), true);
  assert.equal(await accepts("x".repeat(120)), true);
  assert.equal(await accepts("x".repeat(121)), false);
});
