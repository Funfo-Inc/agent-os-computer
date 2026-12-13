// Runtime-side verification of the browser voice token.
//
// MUST stay byte-for-byte compatible with the control plane's mint in
// src/lib/voice/voice-token.ts — the canonical string, the hash and the
// encoding all have to match or every browser call fails to connect. The two
// copies exist because the runtime is a standalone npm project and does not
// import from the Next app; there is a parity test on each side.
//
// The canonical string has no purpose line (unlike the takeover, terminal,
// phone-stream and Claude relay tokens), so on its own a token signed for
// another purpose could pass here: the Claude relay key Cody's commands hold
// is `HMAC("claude-api-relay\n<slug>\n<exp>")`, which reads as a voice token
// for the "tenant" `claude-api-relay`. Changing the canonical string would
// break every call between a control-plane deploy and a runtime update, so the
// runtime pins the tenant instead: a real voice token names THIS computer's
// tenant (a UUID no purpose string equals), and the agent is a plain slug, so
// no field can carry a newline into the signed text.

import { createHmac, timingSafeEqual } from "node:crypto";

export type VoiceTokenPayload = {
  tenantId: string;
  agentSlug: string;
  exp: number;
};

export type VoiceTokenVerdict =
  | { ok: true; payload: VoiceTokenPayload }
  | { ok: false; reason: "malformed" | "bad-signature" | "expired" | "wrong-tenant" };

const SLUG_RE = /^[A-Za-z0-9_-]{1,128}$/;

function canonical(payload: VoiceTokenPayload): string {
  return `${payload.tenantId}\n${payload.agentSlug}\n${payload.exp}`;
}

export function verifyVoiceToken(
  secret: string,
  expectedTenantId: string,
  token: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): VoiceTokenVerdict {
  const parts = token.split(".");
  if (parts.length !== 4) return { ok: false, reason: "malformed" };
  const [tenantId, agentSlug, expText, signature] = parts as [string, string, string, string];
  const exp = Number(expText);
  if (!tenantId || !SLUG_RE.test(agentSlug) || !/^[0-9]{1,12}$/.test(expText) || !Number.isFinite(exp)) {
    return { ok: false, reason: "malformed" };
  }

  const expected = createHmac("sha256", secret)
    .update(canonical({ tenantId, agentSlug, exp }))
    .digest("base64url");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  // Signature before expiry: do not leak whether a forged token was in range.
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, reason: "bad-signature" };
  }
  if (exp <= nowSeconds) return { ok: false, reason: "expired" };
  if (!expectedTenantId || tenantId !== expectedTenantId) return { ok: false, reason: "wrong-tenant" };
  return { ok: true, payload: { tenantId, agentSlug, exp } };
}
