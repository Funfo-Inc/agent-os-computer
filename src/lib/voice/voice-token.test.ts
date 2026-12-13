import assert from "node:assert/strict";
import { test } from "node:test";

import { verifyVoiceToken as verifyOnRuntime } from "../../../apps/mastra-runtime/src/voice/voice-token";
import { mintVoiceToken, verifyVoiceToken, VOICE_TOKEN_TTL_SECONDS } from "./voice-token";

// This token is what lets a BROWSER open the runtime's voice socket, so it is
// the only credential in the system a user's machine ever holds. It has to fail
// closed on every axis, and — because the mint and the verify live in two
// separate packages — the two implementations have to agree exactly.

const SECRET = "gateway-secret-for-tests";
const NOW = 1_800_000_000;

function payload(overrides: Partial<{ tenantId: string; agentSlug: string; exp: number }> = {}) {
  return {
    tenantId: "tenant-1",
    agentSlug: "sales",
    exp: NOW + VOICE_TOKEN_TTL_SECONDS,
    ...overrides,
  };
}

test("a freshly minted token verifies", () => {
  const verdict = verifyVoiceToken(SECRET, mintVoiceToken(SECRET, payload()), NOW);
  assert.equal(verdict.ok, true);
  assert.deepEqual(verdict.ok && verdict.payload, payload());
});

test("the runtime's independent copy agrees with the control plane's mint", () => {
  // The two live in separate packages (the runtime is standalone npm, not part
  // of the pnpm workspace) and must stay byte-for-byte compatible — a drift in
  // the canonical string or the digest encoding breaks every browser call.
  const token = mintVoiceToken(SECRET, payload());
  const verdict = verifyOnRuntime(SECRET, payload().tenantId, token, NOW);
  assert.equal(verdict.ok, true);
  assert.deepEqual(verdict.ok && verdict.payload, payload());
});

test("a token signed with another agent computer's secret is rejected", () => {
  const token = mintVoiceToken("some-other-tenants-secret", payload());
  assert.deepEqual(verifyVoiceToken(SECRET, token, NOW), { ok: false, reason: "bad-signature" });
});

test("tampering with the agent or tenant invalidates it", () => {
  // The agent slug is inside the signature specifically so a token minted for
  // one agent cannot open a session as another.
  const token = mintVoiceToken(SECRET, payload());
  const parts = token.split(".");
  const swapped = ["tenant-1", "finance", parts[2], parts[3]].join(".");
  assert.deepEqual(verifyVoiceToken(SECRET, swapped, NOW), {
    ok: false,
    reason: "bad-signature",
  });
  const otherTenant = ["tenant-2", parts[1], parts[2], parts[3]].join(".");
  assert.deepEqual(verifyVoiceToken(SECRET, otherTenant, NOW), {
    ok: false,
    reason: "bad-signature",
  });
});

test("extending the expiry does not survive, because exp is signed", () => {
  const parts = mintVoiceToken(SECRET, payload()).split(".");
  const extended = [parts[0], parts[1], String(NOW + 999_999), parts[3]].join(".");
  assert.deepEqual(verifyVoiceToken(SECRET, extended, NOW), {
    ok: false,
    reason: "bad-signature",
  });
});

test("an expired token is refused", () => {
  const token = mintVoiceToken(SECRET, payload({ exp: NOW - 1 }));
  assert.deepEqual(verifyVoiceToken(SECRET, token, NOW), { ok: false, reason: "expired" });
  // And it was valid before it lapsed, so this is expiry rather than a bad mint.
  assert.equal(verifyVoiceToken(SECRET, token, NOW - 60).ok, true);
});

test("malformed tokens are refused without throwing", () => {
  for (const token of ["", "a.b.c", "a.b.c.d.e", "...", "a..1.sig"]) {
    const verdict = verifyVoiceToken(SECRET, token, NOW);
    assert.equal(verdict.ok, false, token);
  }
});

test("the TTL is short enough to be dull if it leaks", () => {
  // It rides in a URL query string (browsers cannot set WebSocket headers), so
  // it will end up in logs somewhere. Minutes, not hours.
  assert.ok(VOICE_TOKEN_TTL_SECONDS <= 600);
});
