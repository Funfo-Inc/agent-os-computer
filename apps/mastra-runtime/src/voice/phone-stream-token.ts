// The token that proves a phone stream socket was opened by Twilio for a call
// we answered.
//
// A phone call reaches this computer twice. First Twilio POSTs a webhook
// (incoming / outbound / transfer-status), which we verify with Twilio's own
// signature and answer with TwiML naming our stream socket. Then Twilio opens
// that socket. Nothing was checked on the socket itself (its URL cannot carry a
// query string for a token), so until this token existed it accepted anyone:
// a stranger who opened it and named an agent got a realtime voice session on
// the computer's OpenAI key, with that agent's instructions.
//
// So the webhook, which IS authenticated, mints a token into the TwiML as a
// `<Parameter>`. Twilio hands custom parameters back in the stream's `start`
// frame, and the bridge opens a session only for a token that verifies. The
// token names the agent: the `agentSlug` a client sends is not trusted.
//
// Signed with the gateway secret, like the browser voice token and the browser
// takeover token, with its own purpose line so none of the three can stand in
// for another. Minted and verified here only (the control plane has no part in
// a phone call), so there is no second copy to keep in step.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * How long Twilio has to open the stream after we answer the webhook. The
 * stream follows the TwiML at once, or after a short spoken greeting; five
 * minutes matches the other two tokens and is far more than a call needs.
 */
export const PHONE_STREAM_TOKEN_TTL_SECONDS = 300;

const PURPOSE = "phone-stream";
// Agent slugs as the webhook routes accept them. Enforced on BOTH sides so a
// token's fields can never smuggle a separator into the signed text.
const SLUG_RE = /^[A-Za-z0-9_-]{1,128}$/;
const NONCE_RE = /^[A-Za-z0-9_-]{16,64}$/;
const EXP_RE = /^[0-9]{1,12}$/;

export type PhoneStreamTokenPayload = {
  agentSlug: string;
  /** Unix seconds. */
  exp: number;
  /** Random per token; what makes a token single-use (see the ledger). */
  nonce: string;
};

export type PhoneStreamTokenVerdict =
  | { ok: true; payload: PhoneStreamTokenPayload }
  | { ok: false; reason: "missing" | "malformed" | "bad-signature" | "expired" };

function signature(secret: string, tenantId: string, payload: PhoneStreamTokenPayload): string {
  return createHmac("sha256", secret)
    .update([PURPOSE, tenantId, payload.agentSlug, String(payload.exp), payload.nonce].join("\n"))
    .digest("base64url");
}

/** Mint a token for one stream of one agent. Only call after verifying Twilio's webhook signature. */
export function mintPhoneStreamToken(
  secret: string,
  input: { tenantId: string; agentSlug: string; nowSeconds?: number; ttlSeconds?: number },
): string {
  if (!secret) throw new Error("phone stream token: no signing secret");
  if (!SLUG_RE.test(input.agentSlug)) {
    throw new Error("phone stream token: agent slug is not a plain identifier");
  }
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const payload: PhoneStreamTokenPayload = {
    agentSlug: input.agentSlug,
    exp: now + (input.ttlSeconds ?? PHONE_STREAM_TOKEN_TTL_SECONDS),
    nonce: randomBytes(18).toString("base64url"),
  };
  return [payload.agentSlug, payload.exp, payload.nonce, signature(secret, input.tenantId, payload)].join(".");
}

export function verifyPhoneStreamToken(
  secret: string,
  tenantId: string,
  token: string | null | undefined,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): PhoneStreamTokenVerdict {
  if (!token) return { ok: false, reason: "missing" };
  if (!secret) return { ok: false, reason: "bad-signature" };
  const parts = token.split(".");
  if (parts.length !== 4) return { ok: false, reason: "malformed" };
  const [agentSlug, expText, nonce, presented] = parts as [string, string, string, string];
  if (!SLUG_RE.test(agentSlug) || !EXP_RE.test(expText) || !NONCE_RE.test(nonce) || !presented) {
    return { ok: false, reason: "malformed" };
  }
  const payload: PhoneStreamTokenPayload = { agentSlug, exp: Number(expText), nonce };
  const a = Buffer.from(signature(secret, tenantId, payload));
  const b = Buffer.from(presented);
  // Signature before expiry: do not tell a forger whether the time was right.
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: "bad-signature" };
  if (payload.exp <= nowSeconds) return { ok: false, reason: "expired" };
  return { ok: true, payload };
}

/**
 * Remembers which tokens have opened a stream, so each opens exactly one.
 *
 * Twilio opens one stream per TwiML answer, so a second socket presenting the
 * same token is not Twilio. Only tokens that already verified are recorded, and
 * each is forgotten when it expires, so the ledger holds at most the calls of
 * the last few minutes. In memory: a restart forgets it, and a token minted
 * before the restart is then usable once more until it expires.
 */
export function createPhoneStreamTokenLedger(now: () => number = () => Math.floor(Date.now() / 1000)): {
  consume: (payload: PhoneStreamTokenPayload) => boolean;
} {
  const used = new Map<string, number>();
  return {
    consume(payload) {
      const t = now();
      for (const [nonce, exp] of used) if (exp <= t) used.delete(nonce);
      if (used.has(payload.nonce)) return false;
      used.set(payload.nonce, payload.exp);
      return true;
    },
  };
}
