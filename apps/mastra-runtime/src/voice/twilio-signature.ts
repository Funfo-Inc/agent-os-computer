// Twilio request authentication for the inbound-call webhook.
//
// The webhook is a PUBLIC path — it has to be, Twilio has no way to send our
// gateway secret — so this signature is the only thing separating a real call
// from anyone who guesses the URL and makes our agent dial out or burn realtime
// minutes. Same trust model as the LINE and Slack webhook HMACs already in the
// runtime.
//
// Twilio's scheme (X-Twilio-Signature): take the full request URL exactly as
// Twilio built it, append every POST parameter as key+value sorted by key with
// no separators, HMAC-SHA1 with the account's auth token, base64.

import { createHmac, timingSafeEqual } from "node:crypto";

import { agentScopedSecretKey } from "../secrets.js";

export function computeTwilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
): string {
  const payload = Object.keys(params)
    .sort()
    .reduce((acc, key) => acc + key + params[key], url);
  return createHmac("sha1", authToken).update(Buffer.from(payload, "utf8")).digest("base64");
}

/**
 * Constant-time comparison of the received signature against the expected one.
 * Returns false for a missing token or header rather than throwing — an
 * unconfigured agent must reject calls, not crash the route.
 */
export function verifyTwilioSignature(input: {
  authToken: string | undefined;
  signature: string | null | undefined;
  url: string;
  params: Record<string, string>;
}): boolean {
  if (!input.authToken || !input.signature) return false;
  const expected = computeTwilioSignature(input.authToken, input.url, input.params);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(input.signature, "utf8");
  // timingSafeEqual throws on length mismatch, which is itself a (coarse) leak
  // we avoid by checking length first — the lengths are fixed for valid input.
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Per-agent Twilio credential env keys, matching the LINE/Slack convention.
 *
 * Scoping MUST go through `agentScopedSecretKey` — the shared rule collapses a
 * RUN of non-alphanumerics to a single underscore, so a local
 * `replace(/[^A-Z0-9]/g, "_")` would turn `sales--eu` into `SALES__EU` where
 * the writer stored `SALES_EU`. The reader would then find nothing and every
 * call to that agent would fail signature verification.
 */
export function twilioSecretKeys(agentSlug: string): {
  authToken: string;
  accountSid: string;
  phoneNumber: string;
  webhookUrl: string;
} {
  return {
    authToken: agentScopedSecretKey("TWILIO_AUTH_TOKEN", agentSlug),
    accountSid: agentScopedSecretKey("TWILIO_ACCOUNT_SID", agentSlug),
    phoneNumber: agentScopedSecretKey("TWILIO_PHONE_NUMBER", agentSlug),
    webhookUrl: agentScopedSecretKey("TWILIO_VOICE_WEBHOOK_URL", agentSlug),
  };
}
