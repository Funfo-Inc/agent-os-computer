import assert from "node:assert/strict";
import { test } from "node:test";

import type { ChatMessage } from "@/components/shell/types";

import {
  composeSiteAllowMessage,
  openTailSiteApprovalId,
  parseSiteAllowMessage,
  siteApprovalFromToolOutput,
} from "./browser-site-allow";

// What the agent computer answers when a saved password isn't allowed on the
// page (apps/mastra-runtime/src/tools/browser.ts, `site_approval`).
const REFUSAL = {
  success: false,
  credential: "acme",
  error: "site_not_allowed",
  hint: "…",
  site_approval: {
    request_id: "req-1",
    agent_slug: "browser-10e49508",
    label: "acme",
    username: "ops@acme.test",
    saved_site: "https://acme.test/login",
    host: "acme.test.evil.example",
  },
};

test("the card's request is read from the fill result, as a string or an object", () => {
  for (const output of [REFUSAL, JSON.stringify(REFUSAL)]) {
    assert.deepEqual(siteApprovalFromToolOutput(output), {
      requestId: "req-1",
      agentSlug: "browser-10e49508",
      label: "acme",
      username: "ops@acme.test",
      savedSite: "https://acme.test/login",
      host: "acme.test.evil.example",
    });
  }
  const noSite = { ...REFUSAL, site_approval: { ...REFUSAL.site_approval, saved_site: null, username: "" } };
  assert.equal(siteApprovalFromToolOutput(noSite)?.savedSite, null);
  assert.equal(siteApprovalFromToolOutput(noSite)?.username, null);
});

test("an ordinary fill, a broken result or a request missing a field draws no card", () => {
  for (const output of [
    { success: true, credential: "acme" },
    { success: false, error: "stale_ref" },
    '{"site_approval": ',
    "typed",
    null,
    undefined,
    [REFUSAL],
    { site_approval: { ...REFUSAL.site_approval, host: "" } },
    { site_approval: { ...REFUSAL.site_approval, request_id: undefined } },
    { site_approval: { ...REFUSAL.site_approval, agent_slug: 7 } },
  ]) {
    assert.equal(siteApprovalFromToolOutput(output), null, JSON.stringify(output));
  }
});

function call(id: string, name: string, output: unknown): ChatMessage {
  return { id, role: "agent", toolCall: { toolCallId: id, name, status: "ok", output } } as unknown as ChatMessage;
}
const human = (id: string) => ({ id, role: "human", content: "ok" }) as unknown as ChatMessage;

test("the open request is the last fill that asked, until the person says anything", () => {
  const asked = call("f1", "browser_fill_secret", JSON.stringify(REFUSAL));
  assert.equal(openTailSiteApprovalId([human("u"), asked]), "req-1");
  // The agent's closing prose after the card doesn't settle it.
  assert.equal(openTailSiteApprovalId([human("u"), asked, { id: "p", role: "agent", content: "Waiting." } as unknown as ChatMessage]), "req-1");
  // The person's next message does, whatever it says.
  assert.equal(openTailSiteApprovalId([human("u"), asked, human("answer")]), null);
  // A fill that typed asks nothing.
  assert.equal(openTailSiteApprovalId([human("u"), call("f2", "browser_fill_secret", '{"success":true}')]), null);
  assert.equal(openTailSiteApprovalId([]), null);
});

test("a subagent's fill that asked, inside its hand-over, is the open request too", () => {
  const handOver = call("h", "agent-browser-10e49508", {
    text: "Asked the owner.",
    subAgentToolResults: [{ toolName: "browser_fill_secret", toolCallId: "c1", args: { ref: "e3" }, result: REFUSAL }],
  });
  assert.equal(openTailSiteApprovalId([human("u"), handOver]), "req-1");
  assert.equal(openTailSiteApprovalId([human("u"), handOver, human("answer")]), null);
});

test("the answer round-trips into a chip, including a label with ' on ' in it", () => {
  for (const answer of [
    { allowed: true, label: "acme", host: "login.acme.test" },
    { allowed: false, label: "Bank on Main St", host: "evil.example:8443" },
    { allowed: true, label: "スズケン電子請求書", host: "wb.cdms.jp" },
  ]) {
    assert.deepEqual(parseSiteAllowMessage(composeSiteAllowMessage(answer)), answer);
  }
  assert.match(composeSiteAllowMessage({ allowed: true, label: "acme", host: "a.test" }), /browser_fill_secret again/);
  assert.match(composeSiteAllowMessage({ allowed: false, label: "acme", host: "a.test" }), /Don't type it there/);
  for (const text of ["Allowed sign-in acme on a.test", "[Allowed sign-in acme. Take a new browser_snapshot and call browser_fill_secret again.]", "[Allowed sign-in acme on a b.test. Take a new browser_snapshot and call browser_fill_secret again.]"]) {
    assert.equal(parseSiteAllowMessage(text), null, text);
  }
});
