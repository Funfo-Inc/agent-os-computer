import assert from "node:assert/strict";
import { test } from "node:test";

import { agreementResultPath, agreementReturnPath, hasCurrentLegalAgreement, isSameOriginPost, legalAgreementPath, LEGAL_VERSION, recordLegalAgreement, type AgreementUser, type LegalAcceptance } from "./legal-agreement";

const now = new Date("2026-11-10T05:00:00.000Z");
const receipt: LegalAcceptance = { version: LEGAL_VERSION, locale: "ja", accepted_at: now.toISOString() };

function submission() {
  const form = new FormData();
  form.set("accepted", "yes");
  form.set("version", LEGAL_VERSION);
  form.set("locale", "ja");
  return form;
}

function store(user: AgreementUser | null = { id: "signed-in-person" }) {
  const writes: { userId: string; receipt: LegalAcceptance }[] = [];
  return {
    writes,
    getUser: async () => user,
    now: () => now,
    save: async (userId: string, receipt: LegalAcceptance) => { writes.push({ userId, receipt }); },
  };
}

test("agreement requires affirmative consent to the current version in a supported language", async () => {
  for (const [field, value, expected] of [
    ["accepted", "", "invalid"], ["accepted", "false", "invalid"],
    ["version", "2026-11-10.1", "stale"], ["version", "", "stale"],
    ["locale", "fr", "invalid"], ["locale", "", "invalid"],
  ]) {
    const form = submission();
    form.set(field, value);
    const db = store();
    assert.equal(await recordLegalAgreement(form, db), expected);
    assert.deepEqual(db.writes, []);
  }
});

test("agreement binds the verified user and server time, ignoring caller-supplied identity and time", async () => {
  const form = submission();
  form.set("userId", "another-person");
  form.set("accepted_at", "2000-01-01T00:00:00Z");
  const db = store();
  assert.equal(await recordLegalAgreement(form, db), "accepted");
  assert.deepEqual(db.writes, [{ userId: "signed-in-person", receipt }]);
  const signedOut = store(null);
  assert.equal(await recordLegalAgreement(form, signedOut), "unauthenticated");
  assert.deepEqual(signedOut.writes, []);
});

test("failed saves never report success; retries preserve an existing receipt", async () => {
  const db = store();
  assert.equal(await recordLegalAgreement(submission(), {
    ...db, save: async () => { throw new Error("unavailable"); },
  }), "failed");
  const accepted = store({ id: "signed-in-person", app_metadata: { legal_acceptance: receipt } });
  assert.equal(await recordLegalAgreement(submission(), accepted), "accepted");
  assert.deepEqual(accepted.writes, []);
});

test("page gating trusts only a complete current receipt in server-owned metadata", () => {
  assert.equal(hasCurrentLegalAgreement({ id: "person", app_metadata: { legal_acceptance: receipt } }), true);
  const forged = { id: "person", user_metadata: { legal_acceptance: receipt } };
  assert.equal(hasCurrentLegalAgreement(forged), false);
  for (const value of [null, true, "yes", {}, { ...receipt, version: "old" },
    { ...receipt, accepted_at: "invalid" }, { ...receipt, locale: "invalid" }]) {
    assert.equal(hasCurrentLegalAgreement({ id: "person", app_metadata: { legal_acceptance: value } }), false);
  }
});

test("agreement preserves invitation and deep-link targets without external redirects or loops", () => {
  for (const path of ["/invitations/token", "/acme/hq?thread=abc", "/app"]) {
    assert.equal(agreementReturnPath(path), path);
    assert.equal(new URL(legalAgreementPath(path), "https://agent-os.invalid").searchParams.get("next"), path);
  }
  for (const path of [undefined, "https://example.com", "//example.com", "/\\example.com",
    "/auth/agreement?next=/app", "/auth/agreement/", "/login?next=/app", "/x/../auth/agreement",
    "/auth/%61greement", "/%6Cogin", "/bad%path"]) {
    assert.equal(agreementReturnPath(path), "/app");
  }
});

test("after the form, the browser goes on, back to the form with the reason, or to sign-in", () => {
  assert.equal(agreementResultPath("accepted", "/acme/hq?thread=abc", "ja"), "/acme/hq?thread=abc");
  assert.equal(agreementResultPath("accepted", "https://example.com", "ja"), "/app");
  const login = new URL(agreementResultPath("unauthenticated", "/acme/hq", "ja"), "https://agent-os.invalid");
  assert.equal(login.pathname, "/login");
  assert.equal(login.searchParams.get("next"), legalAgreementPath("/acme/hq"));
  for (const result of ["invalid", "stale", "failed"] as const) {
    const back = new URL(agreementResultPath(result, "/acme/hq", "zh-CN"), "https://agent-os.invalid");
    assert.equal(back.pathname, "/auth/agreement");
    assert.equal(back.searchParams.get("next"), "/acme/hq");
    assert.equal(back.searchParams.get("error"), result);
    assert.equal(back.searchParams.get("lang"), "zh-CN");
  }
});

test("the form accepts a post from its own site only", () => {
  const site = "https://agent-os.test";
  assert.equal(isSameOriginPost(site, site), true);
  assert.equal(isSameOriginPost(null, site), true);
  for (const origin of ["https://example.com", "null", "http://agent-os.test", "https://agent-os.test.example.com"]) {
    assert.equal(isSameOriginPost(origin, site), false, origin);
  }
});
