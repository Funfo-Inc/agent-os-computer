import assert from "node:assert/strict";
import { test } from "node:test";

import { isSubagentDelegationTool, subagentCardCalls } from "@/lib/chat/subagent-cards";

// The shape a real hand-over saved on 2026-12-11 (Sam → Browser Ben): Ben's
// skill lookups failed, then he asked for a sign-in card nobody saw.
const HAND_OVER = {
  text: "スズケン専用の安全なサインインカードを表示しました。",
  subAgentThreadId: "b5614987-…-547832fb",
  subAgentResourceId: "921b7021-…-browser-10e49508",
  subAgentToolResults: [
    { toolName: "skill", toolCallId: "call_a", result: 'Skill "x" not found.', args: { name: "x" } },
    {
      toolName: "browser_request_signin",
      toolCallId: "call_f15f",
      result: { ok: true, agent_slug: "browser-10e49508", label: "スズケン電子請求書", note: "The sign-in card … is now showing" },
      args: { label: "スズケン電子請求書", site: "https://wb.cdms.jp/suzuken/", reason: "請求書PDFを取得するため" },
    },
  ],
};

test("finds the card a subagent asked for, from the JSON string or the object", () => {
  for (const result of [JSON.stringify(HAND_OVER), HAND_OVER]) {
    const calls = subagentCardCalls("agent-browser-10e49508", result);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].toolName, "browser_request_signin");
    assert.equal(calls[0].toolCallId, "call_f15f");
    assert.equal(calls[0].parameters.site, "https://wb.cdms.jp/suzuken/");
    // The card reads which agent's Keychain to save to from the result.
    assert.equal(JSON.parse(calls[0].result ?? "{}").agent_slug, "browser-10e49508");
  }
});

test("only Mastra's agent-<slug> hand-overs, and only card tools that ran", () => {
  assert.deepEqual(subagentCardCalls("agent_run", JSON.stringify(HAND_OVER)), []);
  assert.deepEqual(subagentCardCalls("browser_request_signin", JSON.stringify(HAND_OVER)), []);
  assert.equal(isSubagentDelegationTool("agent-"), false);
  assert.equal(isSubagentDelegationTool("agent-browser-10e49508"), true);
  const failed = { subAgentToolResults: [{ ...HAND_OVER.subAgentToolResults[1], isError: true }] };
  assert.deepEqual(subagentCardCalls("agent-browser-10e49508", failed), []);
});

test("a result still streaming, not JSON, or without calls draws nothing", () => {
  assert.deepEqual(subagentCardCalls("agent-browser-10e49508", undefined), []);
  assert.deepEqual(subagentCardCalls("agent-browser-10e49508", '{"text":"half'), []);
  assert.deepEqual(subagentCardCalls("agent-browser-10e49508", "plain text"), []);
  assert.deepEqual(subagentCardCalls("agent-browser-10e49508", { text: "done" }), []);
});

test("a subagent's fill is a card only when it asks the owner to allow a new site", () => {
  const fill = (result: unknown) => ({ toolName: "browser_fill_secret", toolCallId: "call_fill", args: { ref: "e3" }, result });
  const asks = { success: false, error: "site_not_allowed", site_approval: { request_id: "r1", agent_slug: "browser-10e49508", label: "acme", host: "evil.test" } };
  for (const result of [asks, JSON.stringify(asks)]) {
    const calls = subagentCardCalls("agent-browser-10e49508", { subAgentToolResults: [fill(result)] });
    assert.equal(calls.length, 1);
    assert.equal(JSON.parse(calls[0].result ?? "{}").site_approval.host, "evil.test");
  }
  for (const result of [{ success: true, credential: "acme" }, { success: false, error: "stale_ref" }, "not json", undefined]) {
    assert.deepEqual(subagentCardCalls("agent-browser-10e49508", { subAgentToolResults: [fill(result)] }), [], JSON.stringify(result));
  }
});
