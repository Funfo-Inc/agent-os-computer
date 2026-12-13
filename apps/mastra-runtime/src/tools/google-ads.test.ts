import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { TOOL_AUTH_REQUIREMENTS } from "./auth-requirements.js";
import {
  GOOGLE_ADS_APPLY_CHANGES_TOOL_ID,
  GOOGLE_ADS_PREVIEW_CHANGES_TOOL_ID,
  googleAdsApplyChangesTool,
  googleAdsChangeRefusal,
  googleAdsNeedsAuthMessage,
} from "./google-ads.js";

// Google Ads changes are applied only in a turn a member started
// (docs/integrations/google-ads.md, "Changes"): the platform confirms in
// conversation, and Google's developer policy keeps account changes to what a
// signed-in person asks for. A task's saved instructions, another agent, a
// visitor or a phone caller can't make one.

function turn(values: Record<string, unknown>) {
  return { requestContext: { get: (key: string) => values[key] } };
}

const MEMBER = "11111111-1111-4111-8111-111111111111";

describe("who may apply Google Ads changes", () => {
  it("a member in web chat may", () => {
    assert.equal(googleAdsChangeRefusal(turn({ user_id: MEMBER, session_id: "s1" })), null);
  });

  it("a member in a group or project discussion may", () => {
    for (const trigger_kind of ["feed_channel", "project_topic", "project_artifact", "chat"]) {
      assert.equal(googleAdsChangeRefusal(turn({ user_id: MEMBER, trigger_kind })), null, trigger_kind);
    }
  });

  it("a task's run may not, even with its owner behind it", () => {
    const why = googleAdsChangeRefusal(turn({ owner_user_id: MEMBER, trigger_kind: "task_ticket" }));
    assert.match(why ?? "", /task's run/);
  });

  it("another agent's run, a schedule or a watch may not", () => {
    for (const trigger_kind of ["agent_dispatch", "schedule", "drive_watch", "process_follow_up"]) {
      assert.ok(googleAdsChangeRefusal(turn({ user_id: MEMBER, trigger_kind })), trigger_kind);
    }
  });

  it("a visitor, a phone caller or an evaluation may not", () => {
    assert.ok(googleAdsChangeRefusal(turn({ user_id: MEMBER, visitor_turn: true })));
    assert.ok(googleAdsChangeRefusal(turn({ user_id: MEMBER, call_origin: "phone" })));
    assert.ok(googleAdsChangeRefusal(turn({ user_id: MEMBER, assessment_mode: true })));
    assert.ok(googleAdsChangeRefusal(turn({ user_id: MEMBER, eval_run_id: "e1" })));
  });

  it("a chat-app message with no member behind it may not", () => {
    assert.match(googleAdsChangeRefusal(turn({ channel: "lark" })) ?? "", /No member/);
  });

  it("the apply tool refuses before it calls anything", async () => {
    const result = await googleAdsApplyChangesTool.execute!(
      {
        customer_id: "1234567890",
        changes: [{ action: "pause", resource: "customers/1234567890/campaigns/1" }],
        preview_token: "1.x",
      },
      turn({ owner_user_id: MEMBER, trigger_kind: "task_ticket" }) as never,
    );
    assert.equal((result as { status: string }).status, "not_allowed");
  });
});

describe("the change tools need the agent's Google Ads connection", () => {
  it("both name the google-ads lane", () => {
    for (const id of [GOOGLE_ADS_PREVIEW_CHANGES_TOOL_ID, GOOGLE_ADS_APPLY_CHANGES_TOOL_ID]) {
      const requirement = TOOL_AUTH_REQUIREMENTS[id];
      assert.equal(requirement?.kind, "connection", id);
      assert.equal(requirement && "lane" in requirement ? requirement.lane : null, "google-ads", id);
    }
  });
});

// The control plane says whether the agent computer has its own Google app
// (`googleApp`). Without one, connecting starts with a first-time setup in
// Google Cloud, so the agent is sent to the walkthrough skill; with one, it's
// a single sign-in and the card comes straight away.
describe("what a missing Google Ads connection tells the agent", () => {
  it("no Google app on the agent computer: walk them through making one", () => {
    for (const code of ["not_connected", "reconnect"] as const) {
      const message = googleAdsNeedsAuthMessage(code, { googleApp: "missing" });
      assert.match(message, /google-ads-setup/, code);
      assert.match(message, /request_connection/, code);
    }
  });

  it("an app already saved: one sign-in, no walkthrough", () => {
    const message = googleAdsNeedsAuthMessage("not_connected", { googleApp: "saved" });
    assert.match(message, /one Google sign-in/);
    assert.doesNotMatch(message, /google-ads-setup/);
  });

  // The saved app is often one made for another Google agent, whose project
  // never turned the Google Ads API on (2026-12-04).
  it("an app already saved: the link that turns the API on comes with the card", () => {
    const url =
      "https://console.cloud.google.com/flows/enableapi?apiid=googleads.googleapis.com&project=251058045443";
    const message = googleAdsNeedsAuthMessage("not_connected", { googleApp: "saved", enableApisUrl: url });
    assert.ok(message.includes(url));
    assert.match(message, /Google Ads API/);
    // An older control plane sends no link: the one without a project.
    const plain = googleAdsNeedsAuthMessage("not_connected", { googleApp: "saved" });
    assert.ok(plain.includes("https://console.cloud.google.com/flows/enableapi?apiid=googleads.googleapis.com "));
    // Never a link to anywhere else.
    const odd = googleAdsNeedsAuthMessage("not_connected", { googleApp: "saved", enableApisUrl: "https://example.com/x" });
    assert.ok(!odd.includes("example.com"));
  });

  it("an older control plane that doesn't say: the plain message", () => {
    const message = googleAdsNeedsAuthMessage("not_connected", { ok: false, code: "not_connected" });
    assert.match(message, /request_connection/);
    assert.doesNotMatch(message, /google-ads-setup|one Google sign-in/);
    assert.equal(googleAdsNeedsAuthMessage("reconnect", null), googleAdsNeedsAuthMessage("reconnect", {}));
  });
});
