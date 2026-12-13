import assert from "node:assert/strict";
import { test } from "node:test";

import { verifyBrowserTakeoverToken } from "../../../apps/mastra-runtime/src/browser-takeover-token";
import { verifyTerminalToken } from "../../../apps/mastra-runtime/src/terminal-token";
import { mintBrowserTakeoverToken } from "../browser/takeover-token";
import { TERMINAL_TOKEN_TTL_SECONDS, mintTerminalToken } from "./token";

// This token opens a shell in an agent's sandbox, as one person. The agent
// computer's separate copy has to agree exactly, it has to fail closed on
// every field, and a token for another door (same secret) must not open this
// one.

const SECRET = "gateway-secret-for-tests";
const NOW = 1_800_000_000;

function payload(overrides: Partial<{ tenantId: string; agentSlug: string; user: string; exp: number }> = {}) {
  return {
    tenantId: "tenant-1",
    agentSlug: "claude-code-cody",
    user: "owner@agent-os.local",
    exp: NOW + TERMINAL_TOKEN_TTL_SECONDS,
    ...overrides,
  };
}

test("the agent computer accepts a freshly minted token, person and all", () => {
  const verdict = verifyTerminalToken(SECRET, mintTerminalToken(SECRET, payload()), NOW);
  assert.deepEqual(verdict, { ok: true, payload: payload() });
});

test("it is refused once expired, and with another secret", () => {
  const token = mintTerminalToken(SECRET, payload());
  assert.deepEqual(verifyTerminalToken(SECRET, token, NOW + TERMINAL_TOKEN_TTL_SECONDS), { ok: false, reason: "expired" });
  assert.deepEqual(verifyTerminalToken("another-secret", token, NOW), { ok: false, reason: "bad-signature" });
});

test("changing any field breaks the signature", () => {
  const [, signature] = mintTerminalToken(SECRET, payload()).split(".");
  for (const changed of [
    payload({ tenantId: "tenant-2" }),
    payload({ agentSlug: "another-agent" }),
    payload({ user: "someone-else@example.com" }),
    payload({ exp: NOW + 999_999 }),
  ]) {
    const fields = Buffer.from(JSON.stringify([changed.tenantId, changed.agentSlug, changed.user, changed.exp])).toString(
      "base64url",
    );
    assert.deepEqual(verifyTerminalToken(SECRET, `${fields}.${signature}`, NOW), { ok: false, reason: "bad-signature" });
  }
});

test("garbage is malformed, not an error", () => {
  for (const token of ["", "a", "a.b.c", "not-base64.sig", `${Buffer.from("{}").toString("base64url")}.sig`]) {
    assert.deepEqual(verifyTerminalToken(SECRET, token, NOW), { ok: false, reason: "malformed" });
  }
});

test("a token for the live browser view does not open a shell, nor the other way round", () => {
  const takeover = mintBrowserTakeoverToken(SECRET, { tenantId: "tenant-1", agentSlug: "claude-code-cody", exp: NOW + 300 });
  assert.equal(verifyTerminalToken(SECRET, takeover, NOW).ok, false);
  assert.equal(verifyBrowserTakeoverToken(SECRET, mintTerminalToken(SECRET, payload()), NOW).ok, false);
});
