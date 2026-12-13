import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signEmbedUrl,
  signProvision,
  verifyEmbedUrl,
  verifyProvision,
  type EmbedUrlClaims,
  type ProvisionClaims,
} from "./signing";

const SECRET = "test-secret-0123456789abcdef";
const claims: ProvisionClaims = {
  source: "acme-partner",
  chainId: "2UG03PQRXE",
  email: "info@example.com",
  exp: 2_000_000_000,
};

test("a freshly signed request verifies", () => {
  const sig = signProvision(claims, SECRET);
  assert.deepEqual(verifyProvision(claims, sig, SECRET, 1_000_000_000), {
    ok: true,
  });
});

test("a tampered claim fails the signature check", () => {
  const sig = signProvision(claims, SECRET);
  const tampered = { ...claims, chainId: "OTHERCHAIN" };
  assert.deepEqual(verifyProvision(tampered, sig, SECRET, 1_000_000_000), {
    ok: false,
    reason: "bad_signature",
  });
});

test("the wrong secret fails the signature check", () => {
  const sig = signProvision(claims, SECRET);
  assert.deepEqual(verifyProvision(claims, sig, "wrong-secret", 1_000_000_000), {
    ok: false,
    reason: "bad_signature",
  });
});

test("an expired signature is rejected before the HMAC compare", () => {
  const sig = signProvision(claims, SECRET);
  assert.deepEqual(verifyProvision(claims, sig, SECRET, claims.exp + 1), {
    ok: false,
    reason: "expired",
  });
});

test("signature is URL-safe base64 (no +, /, =)", () => {
  const sig = signProvision(claims, SECRET);
  assert.ok(!/[+/=]/.test(sig), "signature must be URL-safe");
});

// --- signed embed URL (source|email, no chainId, no exp) -------------------

const urlClaims: EmbedUrlClaims = {
  source: "acme-partner",
  email: "info@example.com",
};

test("a freshly signed embed URL verifies", () => {
  const sig = signEmbedUrl(urlClaims, SECRET);
  assert.deepEqual(verifyEmbedUrl(urlClaims, sig, SECRET), { ok: true });
});

test("the embed-URL signature is stable for the same member (no exp)", () => {
  assert.equal(signEmbedUrl(urlClaims, SECRET), signEmbedUrl(urlClaims, SECRET));
});

test("tampering the email fails the embed-URL signature", () => {
  const sig = signEmbedUrl(urlClaims, SECRET);
  const tampered = { ...urlClaims, email: "boss@example.com" };
  assert.deepEqual(verifyEmbedUrl(tampered, sig, SECRET), {
    ok: false,
    reason: "bad_signature",
  });
});

test("the wrong secret fails the embed-URL signature", () => {
  const sig = signEmbedUrl(urlClaims, SECRET);
  assert.deepEqual(verifyEmbedUrl(urlClaims, sig, "wrong-secret"), {
    ok: false,
    reason: "bad_signature",
  });
});

test("provision and embed-URL signatures don't collide", () => {
  // Same secret + overlapping fields must not yield interchangeable signatures.
  const urlSig = signEmbedUrl(urlClaims, SECRET);
  const provSig = signProvision(
    { source: urlClaims.source, chainId: "", email: urlClaims.email, exp: 2_000_000_000 },
    SECRET,
  );
  assert.notEqual(urlSig, provSig);
});
