import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * HMAC signing for the team-embed `provision` request.
 *
 * The host's backend (an embed partner's server) vouches for a chain by signing
 * `source|chainId|email|exp` with the per-Source secret and sending the
 * signature alongside the request. We recompute and `timingSafeEqual`, mirroring
 * the attachment-proxy / freee-oauth patterns. The secret never touches a
 * browser; the signature is single-purpose and expires.
 */

export type ProvisionClaims = {
  source: string;
  chainId: string;
  email: string;
  /** Unix epoch seconds after which the signature is rejected. */
  exp: number;
};

function payload(claims: ProvisionClaims): string {
  // `|` delimiter avoids clashing with `.`/`-` that appear in emails and ids.
  return `${claims.source}|${claims.chainId}|${claims.email}|${claims.exp}`;
}

function base64UrlEncode(value: Buffer): string {
  return value
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

/** Compute the URL-safe base64 HMAC-SHA256 signature over the claims. */
export function signProvision(claims: ProvisionClaims, secret: string): string {
  const buf = createHmac("sha256", secret).update(payload(claims)).digest();
  return base64UrlEncode(buf);
}

function safeEqualB64Url(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const bufA = Buffer.from(a, "base64");
  const bufB = Buffer.from(b, "base64");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: "expired" | "bad_signature" };

/**
 * Verify a provision signature against the Source secret. `nowSeconds` is
 * injectable for tests; defaults to wall-clock.
 */
export function verifyProvision(
  claims: ProvisionClaims,
  signature: string,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): VerifyResult {
  if (!Number.isFinite(claims.exp) || claims.exp < nowSeconds) {
    return { ok: false, reason: "expired" };
  }
  const expected = signProvision(claims, secret);
  if (!safeEqualB64Url(signature, expected)) {
    return { ok: false, reason: "bad_signature" };
  }
  return { ok: true };
}

/**
 * Direct signed-URL embed (no chainId, no exp, no provision round-trip, no
 * ticket). The host's backend puts `email` and this signature straight into the
 * iframe `src`, so every logged-in visitor gets their own signed URL from one
 * template line. The embed page (src/app/embed/team/[handle]/page.tsx) verifies
 * it and mints the session inline.
 *
 * The signed payload is `source|email` — a member is identified by (tenant,
 * email). The signature is therefore STABLE per member (Intercom `user_hash`
 * style): the host can compute it once, and it stays valid until the workspace
 * secret is rotated. That also means the URL is a durable credential for that
 * member — revocation is by regenerating the secret (which invalidates all URLs).
 */
export type EmbedUrlClaims = {
  source: string;
  email: string;
};

function urlPayload(claims: EmbedUrlClaims): string {
  return `${claims.source}|${claims.email}`;
}

/** Compute the URL-safe base64 HMAC-SHA256 signature for a signed embed URL. */
export function signEmbedUrl(claims: EmbedUrlClaims, secret: string): string {
  const buf = createHmac("sha256", secret).update(urlPayload(claims)).digest();
  return base64UrlEncode(buf);
}

/** Verify a signed embed URL's `sig` against the workspace secret. */
export function verifyEmbedUrl(
  claims: EmbedUrlClaims,
  signature: string,
  secret: string,
): VerifyResult {
  const expected = signEmbedUrl(claims, secret);
  if (!safeEqualB64Url(signature, expected)) {
    return { ok: false, reason: "bad_signature" };
  }
  return { ok: true };
}
