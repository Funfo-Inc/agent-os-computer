import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import { claudeApiRelayToken } from "../claude-api-relay.js";
import { verifyVoiceToken } from "./voice-token.js";

const SECRET = "gateway-secret-for-tests";
const TENANT = "3f6c1d2e-8a4b-4c5d-9e0f-112233445566";
const NOW = 1_800_000_000;

// The control plane's mint (src/lib/voice/voice-token.ts), byte for byte.
function mint(tenantId: string, agentSlug: string, exp: number): string {
  const sig = createHmac("sha256", SECRET).update(`${tenantId}\n${agentSlug}\n${exp}`).digest("base64url");
  return `${tenantId}.${agentSlug}.${exp}.${sig}`;
}

test("a token the control plane mints for this computer opens the call", () => {
  const verdict = verifyVoiceToken(SECRET, TENANT, mint(TENANT, "kai-1a2b", NOW + 300), NOW);
  assert.deepEqual(verdict, { ok: true, payload: { tenantId: TENANT, agentSlug: "kai-1a2b", exp: NOW + 300 } });
});

test("a Claude relay key from Cody's commands is not a voice token", () => {
  // Same secret, and its canonical string reads as tenant "claude-api-relay".
  const relayKey = claudeApiRelayToken(SECRET, "cody-1a2b", NOW * 1000);
  const [, slug, exp, sig] = relayKey.split(".");
  const asVoice = `claude-api-relay.${slug}.${exp}.${sig}`;
  assert.deepEqual(verifyVoiceToken(SECRET, TENANT, asVoice, NOW), { ok: false, reason: "wrong-tenant" });
});

test("a token for another tenant is refused even when the signature holds", () => {
  const other = mint("9a9a9a9a-0000-4000-8000-000000000000", "kai-1a2b", NOW + 300);
  assert.deepEqual(verifyVoiceToken(SECRET, TENANT, other, NOW), { ok: false, reason: "wrong-tenant" });
});

test("an agent name that could carry a newline into the signed text is malformed", () => {
  const sneaky = mint(TENANT, "kai\nextra", NOW + 300);
  assert.deepEqual(verifyVoiceToken(SECRET, TENANT, sneaky, NOW), { ok: false, reason: "malformed" });
});

test("expired and forged tokens stay refused", () => {
  assert.deepEqual(verifyVoiceToken(SECRET, TENANT, mint(TENANT, "kai", NOW - 1), NOW), { ok: false, reason: "expired" });
  const forged = mint(TENANT, "kai", NOW + 300).replace(/.$/, (c) => (c === "A" ? "B" : "A"));
  assert.deepEqual(verifyVoiceToken(SECRET, TENANT, forged, NOW), { ok: false, reason: "bad-signature" });
  assert.deepEqual(verifyVoiceToken(SECRET, "", mint(TENANT, "kai", NOW + 300), NOW), { ok: false, reason: "wrong-tenant" });
});
