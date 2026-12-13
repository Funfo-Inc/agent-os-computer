import assert from "node:assert/strict";
import { test } from "node:test";

import { registrationTargetsOtherCallback } from "./client-registration";

const PROD = "https://www.agent-os.sh/api/mcp/oauth/callback";
const LOCAL = "http://localhost:3000/api/mcp/oauth/callback";

// The shape Sentry's DCR returned on 2026-09-28 for a sign-in started on local
// dev — the registration a later sign-in from the deployed app reused, which
// Sentry refused as "Invalid redirect URI".
const localRegistration = JSON.stringify({
  client_id: "vLlVIloWa6-eDUJ5",
  redirect_uris: [LOCAL],
  token_endpoint_auth_method: "none",
});

test("a registration made for another callback is flagged", () => {
  assert.equal(registrationTargetsOtherCallback(localRegistration, PROD), true);
});

test("a registration made for this callback is kept", () => {
  assert.equal(registrationTargetsOtherCallback(localRegistration, LOCAL), false);
  const multi = JSON.stringify({ client_id: "x", redirect_uris: [LOCAL, PROD] });
  assert.equal(registrationTargetsOtherCallback(multi, PROD), false);
});

test("nothing stored, a pre-registered client, or junk is left alone", () => {
  assert.equal(registrationTargetsOtherCallback(undefined, PROD), false);
  assert.equal(registrationTargetsOtherCallback(JSON.stringify({ client_id: "x" }), PROD), false);
  assert.equal(registrationTargetsOtherCallback(JSON.stringify({ client_id: "x", redirect_uris: [] }), PROD), false);
  assert.equal(registrationTargetsOtherCallback("not json", PROD), false);
});
