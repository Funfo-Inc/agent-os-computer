import assert from "node:assert/strict";
import { test } from "node:test";

import {
  EMBED_SECRET_PREFIX,
  generateEmbedSecret,
  isValidOrigin,
  maskSecret,
  normalizeOrigin,
} from "./config-helpers";

// --- normalizeOrigin -------------------------------------------------------

test("normalizeOrigin accepts and canonicalises valid origins", () => {
  assert.equal(normalizeOrigin("https://app.example.com"), "https://app.example.com");
  // Trailing slash / trailing whitespace are stripped to the bare origin.
  assert.equal(normalizeOrigin("https://app.example.com/"), "https://app.example.com");
  assert.equal(normalizeOrigin("  https://app.example.com  "), "https://app.example.com");
  // Host is lower-cased; explicit port is preserved.
  assert.equal(normalizeOrigin("https://APP.Example.COM:8443"), "https://app.example.com:8443");
  // localhost may use http.
  assert.equal(normalizeOrigin("http://localhost:8080"), "http://localhost:8080");
  assert.equal(normalizeOrigin("http://127.0.0.1:3000"), "http://127.0.0.1:3000");
});

test("normalizeOrigin rejects invalid origins", () => {
  const bad = [
    "", // empty
    "   ", // blank
    "example.com", // no scheme
    "ftp://example.com", // wrong scheme
    "https://*.example.com", // wildcard
    "https://app.example.com/path", // has a path
    "https://app.example.com/?q=1", // has a query
    "https://app.example.com/#frag", // has a fragment
    "https://user:pass@example.com", // credentials
    "http://example.com", // non-localhost must be https
  ];
  for (const value of bad) {
    assert.throws(() => normalizeOrigin(value), `expected "${value}" to be rejected`);
    assert.equal(isValidOrigin(value), false, `isValidOrigin("${value}") should be false`);
  }
});

test("isValidOrigin agrees with normalizeOrigin for valid input", () => {
  assert.equal(isValidOrigin("https://app.example.com"), true);
  assert.equal(isValidOrigin("http://localhost:3000"), true);
});

// --- secret format + masking ----------------------------------------------

test("generateEmbedSecret has the emb_ prefix and is URL-safe + high-entropy", () => {
  const secret = generateEmbedSecret();
  assert.ok(secret.startsWith(EMBED_SECRET_PREFIX), "must start with emb_");
  assert.ok(!/[+/=]/.test(secret), "must be URL-safe base64");
  // emb_ (4) + base64url of 32 bytes (43) = 47 chars.
  assert.ok(secret.length >= 40, "must be high-entropy");
  assert.notEqual(generateEmbedSecret(), generateEmbedSecret(), "must be random");
});

test("maskSecret elides the middle and keeps head/tail; short values fully bulleted", () => {
  const secret = `${EMBED_SECRET_PREFIX}${"a".repeat(43)}`;
  const masked = maskSecret(secret);
  assert.ok(masked.startsWith("emb_aaaa"), "keeps the emb_ head");
  assert.ok(masked.includes("…"), "elides the middle");
  assert.ok(masked.endsWith(secret.slice(-4)), "keeps the tail");
  assert.ok(!masked.includes(secret.slice(8, -4)), "does not leak the middle");
  assert.equal(maskSecret(""), "");
  assert.equal(maskSecret(null), "");
  assert.equal(maskSecret("short"), "•••••");
});
