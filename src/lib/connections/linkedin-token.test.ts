import assert from "node:assert/strict";
import { test } from "node:test";

import {
  LINKEDIN_EXPIRED_ERROR,
  LINKEDIN_SCOPES,
  linkedinConnectionView,
  linkedinDaysLeft,
  linkedinIdentity,
  linkedinScopeProblem,
} from "@/lib/connections/linkedin-token";

const NOW = Date.UTC(2026, 10, 9, 12);
const DAY = 86_400_000;

test("the scope list is the two self-serve products, and stays fixed", () => {
  // Changing this list makes LinkedIn invalidate every token members granted
  // before — a test edit here must be a deliberate decision.
  assert.deepEqual([...LINKEDIN_SCOPES], ["openid", "profile", "email", "w_member_social"]);
});

test("a token without the posting scope is refused, whichever separator LinkedIn uses", () => {
  assert.equal(linkedinScopeProblem("email,openid,profile,w_member_social"), null);
  assert.equal(linkedinScopeProblem("openid profile email w_member_social"), null);
  assert.match(linkedinScopeProblem("openid,profile,email")!, /Share on LinkedIn/);
  assert.match(linkedinScopeProblem("w_member_social")!, /OpenID Connect/);
});

test("names the account by name and email", () => {
  assert.equal(linkedinIdentity({ name: "Mei Tanaka", email: "mei@example.com" }), "Mei Tanaka · mei@example.com");
  assert.equal(linkedinIdentity({ name: "Mei Tanaka", email: null }), "Mei Tanaka");
  assert.equal(linkedinIdentity({}), null);
});

test("an active token reads active with its expiry", () => {
  const view = linkedinConnectionView(
    { status: "active", error: null, token: { expires_at: NOW + 30 * DAY, name: "Mei" } },
    NOW,
  );
  assert.equal(view.status, "active");
  assert.equal(view.expiresAt, new Date(NOW + 30 * DAY).toISOString());
  assert.equal(view.accountEmail, "Mei");
});

test("an expired token reads as needs-reconnect without asking LinkedIn", () => {
  const view = linkedinConnectionView(
    { status: "active", error: null, token: { expires_at: NOW - 1, name: "Mei" } },
    NOW,
  );
  assert.equal(view.status, "error");
  assert.equal(view.error, LINKEDIN_EXPIRED_ERROR);
});

test("pending and failed rows keep their state and show no expiry", () => {
  assert.deepEqual(linkedinConnectionView({ status: "pending", error: null, token: {} }, NOW), {
    status: "pending",
    accountEmail: null,
    error: null,
    expiresAt: null,
  });
  const failed = linkedinConnectionView(
    { status: "error", error: "Sign-in failed: nope", token: { expires_at: NOW + DAY } },
    NOW,
  );
  assert.equal(failed.status, "error");
  assert.equal(failed.error, "Sign-in failed: nope");
  assert.equal(failed.expiresAt, null);
});

test("counts whole days left", () => {
  assert.equal(linkedinDaysLeft(NOW + 6.9 * DAY, NOW), 6);
  assert.equal(linkedinDaysLeft(NOW - DAY, NOW), 0);
  assert.equal(linkedinDaysLeft(null, NOW), null);
});
