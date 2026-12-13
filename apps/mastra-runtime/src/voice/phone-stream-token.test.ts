import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import { verifyBrowserTakeoverToken } from "../browser-takeover-token.js";
import {
  createPhoneStreamTokenLedger,
  mintPhoneStreamToken,
  PHONE_STREAM_TOKEN_TTL_SECONDS,
  verifyPhoneStreamToken,
} from "./phone-stream-token.js";
import { verifyVoiceToken } from "./voice-token.js";

const SECRET = "gateway-secret-of-this-computer";
const TENANT = "11111111-2222-4333-8444-555555555555";
const NOW = 1_800_000_000;

const mint = (agentSlug = "rosa", nowSeconds = NOW) =>
  mintPhoneStreamToken(SECRET, { tenantId: TENANT, agentSlug, nowSeconds });

test("a minted token verifies and names its agent", () => {
  const verdict = verifyPhoneStreamToken(SECRET, TENANT, mint("rosa"), NOW + 5);
  assert.equal(verdict.ok, true);
  assert.ok(verdict.ok);
  assert.equal(verdict.payload.agentSlug, "rosa");
  assert.equal(verdict.payload.exp, NOW + PHONE_STREAM_TOKEN_TTL_SECONDS);
});

test("a stream with no token is refused", () => {
  for (const token of [undefined, null, ""]) {
    assert.deepEqual(verifyPhoneStreamToken(SECRET, TENANT, token, NOW), { ok: false, reason: "missing" });
  }
});

test("a token expires", () => {
  const token = mint();
  assert.equal(verifyPhoneStreamToken(SECRET, TENANT, token, NOW + PHONE_STREAM_TOKEN_TTL_SECONDS - 1).ok, true);
  assert.deepEqual(verifyPhoneStreamToken(SECRET, TENANT, token, NOW + PHONE_STREAM_TOKEN_TTL_SECONDS), {
    ok: false,
    reason: "expired",
  });
});

test("changing any field breaks the signature", () => {
  const [slug, exp, nonce, sig] = mint("rosa").split(".") as [string, string, string, string];
  const forged = [
    ["private-assistant", exp, nonce, sig], // another agent
    [slug, String(Number(exp) + 3600), nonce, sig], // a longer life
    [slug, exp, `${nonce.slice(0, -1)}${nonce.endsWith("A") ? "B" : "A"}`, sig], // another stream
    [slug, exp, nonce, `${sig.slice(0, -1)}${sig.endsWith("A") ? "B" : "A"}`],
  ];
  for (const parts of forged) {
    assert.deepEqual(verifyPhoneStreamToken(SECRET, TENANT, parts.join("."), NOW), {
      ok: false,
      reason: "bad-signature",
    });
  }
});

test("a token from another computer, or another secret, is refused", () => {
  const token = mint();
  assert.equal(verifyPhoneStreamToken(SECRET, "another-tenant", token, NOW).ok, false);
  assert.equal(verifyPhoneStreamToken("another-secret", TENANT, token, NOW).ok, false);
  // A computer with no secret verifies nothing, rather than everything.
  assert.equal(verifyPhoneStreamToken("", TENANT, token, NOW).ok, false);
});

test("malformed tokens are refused before any signing", () => {
  for (const token of [
    "rosa",
    "rosa.1.2",
    "a.b.c.d.e",
    `ro sa.${NOW + 60}.aaaaaaaaaaaaaaaaaaaaaaaa.sig`,
    `rosa.soon.aaaaaaaaaaaaaaaaaaaaaaaa.sig`,
    `rosa.${NOW + 60}.short.sig`,
    `rosa.${NOW + 60}.aaaaaaaaaaaaaaaaaaaaaaaa.`,
    `ro\nsa.${NOW + 60}.aaaaaaaaaaaaaaaaaaaaaaaa.sig`,
  ]) {
    assert.deepEqual(verifyPhoneStreamToken(SECRET, TENANT, token, NOW), { ok: false, reason: "malformed" }, token);
  }
});

test("only a plain agent slug can be minted", () => {
  for (const agentSlug of ["", "ro.sa", "ro sa", "ro\nsa", "a".repeat(200)]) {
    assert.throws(() => mintPhoneStreamToken(SECRET, { tenantId: TENANT, agentSlug }), /plain identifier/);
  }
  assert.throws(() => mintPhoneStreamToken("", { tenantId: TENANT, agentSlug: "rosa" }), /signing secret/);
});

test("the other tokens signed with the same secret cannot open a phone stream", () => {
  // The browser voice token and the browser takeover token are signed with the
  // gateway secret too. Either one, in any arrangement of its own fields, must
  // not verify here, and a phone stream token must not verify there.
  const exp = NOW + 300;
  const voiceSig = createHmac("sha256", SECRET).update(`${TENANT}\nrosa\n${exp}`).digest("base64url");
  const voiceToken = `${TENANT}.rosa.${exp}.${voiceSig}`;
  assert.equal(verifyVoiceToken(SECRET, TENANT, voiceToken, NOW).ok, true, "sanity: a real browser voice token");
  assert.equal(verifyPhoneStreamToken(SECRET, TENANT, voiceToken, NOW).ok, false);
  assert.equal(verifyPhoneStreamToken(SECRET, TENANT, `rosa.${exp}.${"a".repeat(24)}.${voiceSig}`, NOW).ok, false);

  const phoneToken = mint("rosa");
  assert.equal(verifyVoiceToken(SECRET, TENANT, phoneToken, NOW).ok, false);
  assert.equal(verifyBrowserTakeoverToken(SECRET, phoneToken, NOW).ok, false);
});

test("each token opens one stream", () => {
  let now = NOW;
  const ledger = createPhoneStreamTokenLedger(() => now);
  const first = verifyPhoneStreamToken(SECRET, TENANT, mint("rosa"), NOW);
  const second = verifyPhoneStreamToken(SECRET, TENANT, mint("rosa"), NOW);
  assert.ok(first.ok && second.ok);
  assert.equal(ledger.consume(first.payload), true);
  assert.equal(ledger.consume(first.payload), false, "the same token again is not Twilio");
  assert.equal(ledger.consume(second.payload), true, "another call's token is unaffected");
  // Once a token has expired it can no longer verify, so the ledger forgets it.
  now = NOW + PHONE_STREAM_TOKEN_TTL_SECONDS + 1;
  const later = verifyPhoneStreamToken(SECRET, TENANT, mint("rosa", now), now);
  assert.ok(later.ok);
  assert.equal(ledger.consume(later.payload), true);
});

test("two tokens for the same agent at the same second differ", () => {
  assert.notEqual(mint("rosa"), mint("rosa"));
});
