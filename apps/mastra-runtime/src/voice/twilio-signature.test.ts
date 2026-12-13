import assert from "node:assert/strict";
import { test } from "node:test";

import {
  computeTwilioSignature,
  twilioSecretKeys,
  verifyTwilioSignature,
} from "./twilio-signature";
import { flattenSystemMessage } from "./resolve-agent";

// The inbound-call webhook is a PUBLIC path — it has to be, Twilio cannot send
// our gateway secret. This signature is the only thing between a real call and
// anyone who guesses the URL, so these tests are about rejecting, not accepting.

const TOKEN = "test_auth_token";
const URL_ = "https://runtime.example/api/agents/sales/channels/voice/incoming";

test("a correctly signed request is accepted", () => {
  const params = { CallSid: "CA1", From: "+15551234567", To: "+15557654321" };
  const signature = computeTwilioSignature(TOKEN, URL_, params);
  assert.equal(verifyTwilioSignature({ authToken: TOKEN, signature, url: URL_, params }), true);
});

test("params are folded in sorted key order, not arrival order", () => {
  // Twilio sorts by key; if we did not, a reordered form body would fail to
  // verify a legitimate call.
  const a = computeTwilioSignature(TOKEN, URL_, { b: "2", a: "1" });
  const b = computeTwilioSignature(TOKEN, URL_, { a: "1", b: "2" });
  assert.equal(a, b);
});

test("tampering with any part invalidates the signature", () => {
  const params = { CallSid: "CA1", From: "+15551234567" };
  const signature = computeTwilioSignature(TOKEN, URL_, params);
  // Changed caller.
  assert.equal(
    verifyTwilioSignature({
      authToken: TOKEN,
      signature,
      url: URL_,
      params: { ...params, From: "+15559999999" },
    }),
    false,
  );
  // Different agent's URL — stops a signature being replayed across agents.
  assert.equal(
    verifyTwilioSignature({
      authToken: TOKEN,
      signature,
      url: URL_.replace("/sales/", "/finance/"),
      params,
    }),
    false,
  );
  // Wrong account token.
  assert.equal(
    verifyTwilioSignature({ authToken: "other", signature, url: URL_, params }),
    false,
  );
});

test("a missing token or header rejects rather than throws", () => {
  const params = { CallSid: "CA1" };
  const signature = computeTwilioSignature(TOKEN, URL_, params);
  // An agent with no Twilio credentials must refuse calls, not crash the route.
  assert.equal(verifyTwilioSignature({ authToken: undefined, signature, url: URL_, params }), false);
  assert.equal(verifyTwilioSignature({ authToken: TOKEN, signature: null, url: URL_, params }), false);
  // A short/garbage signature must not blow up the length-sensitive compare.
  assert.equal(verifyTwilioSignature({ authToken: TOKEN, signature: "x", url: URL_, params }), false);
});

test("secret keys follow the per-agent channel convention", () => {
  assert.deepEqual(twilioSecretKeys("sales"), {
    authToken: "TWILIO_AUTH_TOKEN__SALES",
    accountSid: "TWILIO_ACCOUNT_SID__SALES",
    phoneNumber: "TWILIO_PHONE_NUMBER__SALES",
    webhookUrl: "TWILIO_VOICE_WEBHOOK_URL__SALES",
  });
  assert.equal(twilioSecretKeys("sales-eu.2").authToken, "TWILIO_AUTH_TOKEN__SALES_EU_2");
});

test("slug scoping collapses runs, matching the writer's rule exactly", () => {
  // The shared `agentScopedSecretKey` collapses a RUN of non-alphanumerics to
  // ONE underscore. A local `[^A-Z0-9]` replace would yield SALES__EU here and
  // read a key the register flow never wrote — every call to that agent would
  // then fail signature verification.
  assert.equal(twilioSecretKeys("sales--eu").authToken, "TWILIO_AUTH_TOKEN__SALES_EU");
  assert.equal(twilioSecretKeys("a.-_b").phoneNumber, "TWILIO_PHONE_NUMBER__A_B");
});

// A voice call must carry the agent's real personality. Falling back to the
// generic prompt because SystemMessage wasn't a bare string would look like it
// worked while stripping the agent of everything that makes it itself.
test("system messages flatten to text in every shape core returns", () => {
  assert.equal(flattenSystemMessage("be brief"), "be brief");
  assert.equal(flattenSystemMessage({ role: "system", content: "be brief" }), "be brief");
  assert.equal(flattenSystemMessage(["one", { content: "two" }]), "one\n\ntwo");
  assert.equal(flattenSystemMessage(undefined), "");
  assert.equal(flattenSystemMessage(null), "");
});
