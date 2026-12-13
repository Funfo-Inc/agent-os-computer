import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { LARK_SIGNIN_ENDED_KIND, parseLarkSignInEndedPayload } from "./lark-signin-ended";

describe("parseLarkSignInEndedPayload", () => {
  it("reads a stored payload", () => {
    assert.deepEqual(
      parseLarkSignInEndedPayload({
        agentSlug: "lark-c639fcc9",
        agentName: "Lark Leo",
        userOpenId: "ou_1234",
        userName: "Wei",
        reason: "removed",
      }),
      {
        agentSlug: "lark-c639fcc9",
        agentName: "Lark Leo",
        userOpenId: "ou_1234",
        userName: "Wei",
        reason: "removed",
      },
    );
  });

  it("names the agent by slug and leaves the person unnamed when the names are missing", () => {
    assert.deepEqual(
      parseLarkSignInEndedPayload({ agentSlug: "leo", userOpenId: "ou_1234", reason: "expired" }),
      { agentSlug: "leo", agentName: "leo", userOpenId: "ou_1234", userName: "", reason: "expired" },
    );
    assert.equal(
      parseLarkSignInEndedPayload({
        agentSlug: "leo",
        agentName: "",
        userOpenId: "ou_1234",
        userName: 7,
        reason: "expired",
      })?.agentName,
      "leo",
    );
  });

  it("drops a payload without an agent, a person or a known reason", () => {
    assert.equal(parseLarkSignInEndedPayload({ userOpenId: "ou_1234", reason: "expired" }), null);
    assert.equal(parseLarkSignInEndedPayload({ agentSlug: "leo", reason: "expired" }), null);
    assert.equal(parseLarkSignInEndedPayload({ agentSlug: "leo", userOpenId: "", reason: "expired" }), null);
    assert.equal(parseLarkSignInEndedPayload({ agentSlug: "leo", userOpenId: "ou_1234" }), null);
    assert.equal(
      parseLarkSignInEndedPayload({ agentSlug: "leo", userOpenId: "ou_1234", reason: "logout" }),
      null,
    );
    assert.equal(parseLarkSignInEndedPayload(null), null);
    assert.equal(parseLarkSignInEndedPayload("lark_signin_ended"), null);
  });
});

// That the database still allows every notification kind is checked on the
// schema: supabase/tests/service_only_objects.test.sql.
