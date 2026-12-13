// Short-lived tokens that let a BROWSER open the runtime's voice socket.
//
// Every other control-plane → runtime call carries the per-tenant gateway
// secret, but this socket is opened by the user's browser: the secret cannot go
// there, and Vercel cannot proxy a WebSocket to hide it. So the control plane
// (which has already authenticated the user and checked they may use this
// agent) mints a token scoped to one agent and a few minutes, and the runtime
// verifies it with the same gateway secret it already holds.
//
// Deliberately NOT a JWT library: the payload is three fields and both sides
// live in this repo, so a dependency buys nothing over an HMAC over a canonical
// string — and keeping it tiny means the runtime copy (which must agree byte
// for byte) is easy to keep in sync.

import { createHmac, timingSafeEqual } from "node:crypto";

/** Long enough to survive a slow mic permission prompt, short enough to be dull if leaked. */
export const VOICE_TOKEN_TTL_SECONDS = 300;

export type VoiceTokenPayload = {
  tenantId: string;
  agentSlug: string;
  /** Unix seconds. */
  exp: number;
};

function canonical(payload: VoiceTokenPayload): string {
  // Fixed field order — a token is only verifiable if both sides serialize the
  // same way, so this must never become JSON.stringify over an object literal.
  return `${payload.tenantId}\n${payload.agentSlug}\n${payload.exp}`;
}

function sign(secret: string, payload: VoiceTokenPayload): string {
  return createHmac("sha256", secret).update(canonical(payload)).digest("base64url");
}

export function mintVoiceToken(secret: string, payload: VoiceTokenPayload): string {
  return `${payload.tenantId}.${payload.agentSlug}.${payload.exp}.${sign(secret, payload)}`;
}

export type VoiceTokenVerdict =
  | { ok: true; payload: VoiceTokenPayload }
  | { ok: false; reason: "malformed" | "bad-signature" | "expired" };

/**
 * Verify a token. `nowSeconds` is injectable so expiry is testable without
 * sleeping or freezing the clock.
 */
export function verifyVoiceToken(
  secret: string,
  token: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): VoiceTokenVerdict {
  const parts = token.split(".");
  if (parts.length !== 4) return { ok: false, reason: "malformed" };
  const [tenantId, agentSlug, expText, signature] = parts as [string, string, string, string];
  const exp = Number(expText);
  if (!tenantId || !agentSlug || !Number.isFinite(exp)) return { ok: false, reason: "malformed" };

  const payload: VoiceTokenPayload = { tenantId, agentSlug, exp };
  const expected = sign(secret, payload);
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  // Check the signature BEFORE expiry: an attacker should not be able to learn
  // whether a forged token's timestamp was in range.
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, reason: "bad-signature" };
  }
  if (exp <= nowSeconds) return { ok: false, reason: "expired" };
  return { ok: true, payload };
}
