import assert from "node:assert/strict";
import { test } from "node:test";

import {
  isPresenceEligibleAccount,
  memberPresenceEnabledFor,
  memberPresenceGloballyEnabled,
} from "./config";

const HQ = { tenantId: "11111111-1111-1111-1111-111111111111", tenantSlug: "acme-hq" };
const OTHER = { tenantId: "22222222-2222-2222-2222-222222222222", tenantSlug: "acme" };

test("presence is off unless the flag is exactly 'true'", () => {
  assert.equal(memberPresenceGloballyEnabled({}), false);
  assert.equal(memberPresenceGloballyEnabled({ MEMBER_PRESENCE_ENABLED: "1" }), false);
  assert.equal(memberPresenceGloballyEnabled({ MEMBER_PRESENCE_ENABLED: "false" }), false);
  assert.equal(memberPresenceGloballyEnabled({ MEMBER_PRESENCE_ENABLED: "true" }), true);
  // The pilot list alone never turns it on.
  assert.equal(memberPresenceEnabledFor(HQ, { MEMBER_PRESENCE_TENANTS: "acme-hq" }), false);
});

test("an empty pilot list means every agent computer once the flag is on", () => {
  const env = { MEMBER_PRESENCE_ENABLED: "true", MEMBER_PRESENCE_TENANTS: " " };
  assert.equal(memberPresenceEnabledFor(HQ, env), true);
  assert.equal(memberPresenceEnabledFor(OTHER, env), true);
});

test("the pilot list matches slugs or tenant ids, case-insensitively", () => {
  const bySlug = { MEMBER_PRESENCE_ENABLED: "true", MEMBER_PRESENCE_TENANTS: " Acme-HQ ,other" };
  assert.equal(memberPresenceEnabledFor(HQ, bySlug), true);
  assert.equal(memberPresenceEnabledFor(OTHER, bySlug), false);

  const byId = { MEMBER_PRESENCE_ENABLED: "true", MEMBER_PRESENCE_TENANTS: OTHER.tenantId.toUpperCase() };
  assert.equal(memberPresenceEnabledFor(OTHER, byId), true);
  assert.equal(memberPresenceEnabledFor(HQ, byId), false);
});

test("anonymous and embed-provisioned accounts are not people on the chart", () => {
  assert.equal(isPresenceEligibleAccount({ user_metadata: { username: "wei" } }), true);
  assert.equal(isPresenceEligibleAccount({ user_metadata: null }), true);
  assert.equal(isPresenceEligibleAccount({ is_anonymous: true, user_metadata: {} }), false);
  assert.equal(isPresenceEligibleAccount({ user_metadata: { embed: "shop-embed" } }), false);
  // Same test as the SQL (`raw_user_meta_data ->> 'embed' is null`): a JSON
  // null embed key is no embed.
  assert.equal(isPresenceEligibleAccount({ user_metadata: { embed: null } }), true);
});
