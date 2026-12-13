import assert from "node:assert/strict";
import { test } from "node:test";

import {
  verifyBrowserTakeoverToken as verifyOnRuntime,
  verifyBrowserWatchToken as verifyWatchOnRuntime,
} from "../../../apps/mastra-runtime/src/browser-takeover-token";
import { verifyVoiceToken as verifyVoiceOnRuntime } from "../../../apps/mastra-runtime/src/voice/voice-token";
import { mintVoiceToken } from "../voice/voice-token";
import {
  BROWSER_TAKEOVER_TOKEN_TTL_SECONDS,
  mintBrowserTakeoverToken,
  mintBrowserWatchToken,
  verifyBrowserTakeoverToken,
} from "./takeover-token";

// This token hands a user's machine the controls of an agent's browser — every
// cookie, every signed-in site in that profile. It has to fail closed on every
// axis, the runtime's separate copy has to agree exactly, and the voice token
// (same shape, same secret) must not open this door.

const SECRET = "gateway-secret-for-tests";
const NOW = 1_800_000_000;

function payload(overrides: Partial<{ tenantId: string; agentSlug: string; exp: number }> = {}) {
  return {
    tenantId: "tenant-1",
    agentSlug: "browser-ben",
    exp: NOW + BROWSER_TAKEOVER_TOKEN_TTL_SECONDS,
    ...overrides,
  };
}

test("a freshly minted token verifies", () => {
  const verdict = verifyBrowserTakeoverToken(SECRET, mintBrowserTakeoverToken(SECRET, payload()), NOW);
  assert.equal(verdict.ok, true);
  assert.deepEqual(verdict.ok && verdict.payload, payload());
});

test("the runtime's independent copy agrees with the control plane's mint", () => {
  const token = mintBrowserTakeoverToken(SECRET, payload());
  const verdict = verifyOnRuntime(SECRET, token, NOW);
  assert.equal(verdict.ok, true);
  assert.deepEqual(verdict.ok && verdict.payload, payload());
});

test("a voice token for the same agent does not open the takeover socket, nor the reverse", () => {
  // Same tenant, agent, expiry and secret — only the purpose differs, and that
  // is inside the signature on both sides.
  const voice = mintVoiceToken(SECRET, payload());
  assert.deepEqual(verifyBrowserTakeoverToken(SECRET, voice, NOW), { ok: false, reason: "bad-signature" });
  assert.deepEqual(verifyOnRuntime(SECRET, voice, NOW), { ok: false, reason: "bad-signature" });
  const takeover = mintBrowserTakeoverToken(SECRET, payload());
  assert.deepEqual(verifyVoiceOnRuntime(SECRET, payload().tenantId, takeover, NOW), { ok: false, reason: "bad-signature" });
});

test("a token signed with another agent computer's secret is rejected", () => {
  const token = mintBrowserTakeoverToken("some-other-tenants-secret", payload());
  assert.deepEqual(verifyBrowserTakeoverToken(SECRET, token, NOW), {
    ok: false,
    reason: "bad-signature",
  });
});

test("tampering with the agent or tenant invalidates it", () => {
  const parts = mintBrowserTakeoverToken(SECRET, payload()).split(".");
  const swapped = ["tenant-1", "finance", parts[2], parts[3]].join(".");
  assert.deepEqual(verifyBrowserTakeoverToken(SECRET, swapped, NOW), {
    ok: false,
    reason: "bad-signature",
  });
  const otherTenant = ["tenant-2", parts[1], parts[2], parts[3]].join(".");
  assert.deepEqual(verifyBrowserTakeoverToken(SECRET, otherTenant, NOW), {
    ok: false,
    reason: "bad-signature",
  });
});

test("extending the expiry does not survive, because exp is signed", () => {
  const parts = mintBrowserTakeoverToken(SECRET, payload()).split(".");
  const extended = [parts[0], parts[1], String(NOW + 999_999), parts[3]].join(".");
  assert.deepEqual(verifyBrowserTakeoverToken(SECRET, extended, NOW), {
    ok: false,
    reason: "bad-signature",
  });
});

test("an expired token is refused", () => {
  const token = mintBrowserTakeoverToken(SECRET, payload({ exp: NOW - 1 }));
  assert.deepEqual(verifyBrowserTakeoverToken(SECRET, token, NOW), { ok: false, reason: "expired" });
  assert.equal(verifyBrowserTakeoverToken(SECRET, token, NOW - 60).ok, true);
});

test("malformed tokens are refused without throwing", () => {
  for (const token of ["", "a.b.c", "a.b.c.d.e", "...", "a..1.sig"]) {
    assert.equal(verifyBrowserTakeoverToken(SECRET, token, NOW).ok, false, token);
    assert.equal(verifyOnRuntime(SECRET, token, NOW).ok, false, token);
  }
});

test("the TTL is short enough to be dull if it leaks", () => {
  // It rides in a URL query string, so it will end up in a log somewhere.
  assert.ok(BROWSER_TAKEOVER_TOKEN_TTL_SECONDS <= 600);
});

// --- The watch token ----------------------------------------------------------

function watchPayload(overrides: Partial<{ tenantId: string; agentSlug: string; thread: string; exp: number }> = {}) {
  return {
    tenantId: "tenant-1",
    agentSlug: "browser-ben",
    thread: "0b6f4e2a-6c1d-4f0e-9d7a-2f5b8c3e1a90",
    exp: NOW + BROWSER_TAKEOVER_TOKEN_TTL_SECONDS,
    ...overrides,
  };
}

test("a watch token verifies on the runtime, with the chat it was signed for", () => {
  const verdict = verifyWatchOnRuntime(SECRET, mintBrowserWatchToken(SECRET, watchPayload()), NOW);
  assert.deepEqual(verdict, { ok: true, payload: watchPayload() });
});

test("a chat id with dots or other characters survives the token", () => {
  const thread = "lark:oc_1.2/x y";
  const verdict = verifyWatchOnRuntime(SECRET, mintBrowserWatchToken(SECRET, watchPayload({ thread })), NOW);
  assert.equal(verdict.ok && verdict.payload.thread, thread);
});

test("the chat is inside the signature: swapping it fails", () => {
  const token = mintBrowserWatchToken(SECRET, watchPayload());
  const parts = token.split(".");
  parts[2] = Buffer.from("someone-elses-chat", "utf8").toString("base64url");
  assert.deepEqual(verifyWatchOnRuntime(SECRET, parts.join("."), NOW), { ok: false, reason: "bad-signature" });
});

test("a watch token and a takeover token never verify as each other", () => {
  const watch = mintBrowserWatchToken(SECRET, watchPayload());
  assert.deepEqual(verifyOnRuntime(SECRET, watch, NOW), { ok: false, reason: "malformed" });
  assert.deepEqual(verifyBrowserTakeoverToken(SECRET, watch, NOW), { ok: false, reason: "malformed" });
  // A takeover token dressed up with a chat: the purpose differs, so the signature does.
  const takeover = mintBrowserTakeoverToken(SECRET, payload()).split(".");
  const dressed = [takeover[0], takeover[1], Buffer.from("chat", "utf8").toString("base64url"), takeover[2], takeover[3]].join(".");
  assert.deepEqual(verifyWatchOnRuntime(SECRET, dressed, NOW), { ok: false, reason: "bad-signature" });
});

test("a watch token fails closed: another secret, expired, re-spelled chat", () => {
  assert.deepEqual(verifyWatchOnRuntime("other-secret", mintBrowserWatchToken(SECRET, watchPayload()), NOW), {
    ok: false,
    reason: "bad-signature",
  });
  assert.deepEqual(verifyWatchOnRuntime(SECRET, mintBrowserWatchToken(SECRET, watchPayload({ exp: NOW })), NOW), {
    ok: false,
    reason: "expired",
  });
  // Padding is not base64url: the same bytes spelled another way are refused.
  const parts = mintBrowserWatchToken(SECRET, watchPayload({ thread: "ab" })).split(".");
  parts[2] = `${parts[2]}=`;
  assert.deepEqual(verifyWatchOnRuntime(SECRET, parts.join("."), NOW), { ok: false, reason: "malformed" });
});
