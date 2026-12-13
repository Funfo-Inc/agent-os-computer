/**
 * Stable opaque URLs for chat attachments handed to upstream LLM providers.
 *
 * Background:
 *   When `/api/chat` forwards a user message that includes a file, the AI
 *   SDK / Mastra stamps the file URL into the message history and replays
 *   it verbatim on every subsequent turn (OpenAI's `/v1/responses` does
 *   a server-side download of every file URL it sees, even ones that
 *   appeared in earlier turns). If that URL is a raw R2 presigned URL
 *   with a 1h TTL, the thread wedges as soon as the signature expires:
 *   OpenAI hits R2, gets a 403, and rejects the whole request with
 *   `invalid_value`. The conversation is unrecoverable without manual
 *   intervention.
 *
 *   The proper fix is to hand OpenAI a URL we control, then re-presign
 *   the actual R2 object freshly on every request. This module owns the
 *   HMAC envelope that makes that URL safe to expose: it binds the
 *   request to a specific tenant + Drive object + user for a bounded
 *   window. The endpoint at `/api/attachments/[objectId]` consumes
 *   these tokens and 302s to a fresh short-lived R2 URL.
 *
 * Token shape:
 *   `${objectId}.${userId}.${tenantId}.${expiresAt}` signed with HMAC-SHA256
 *   under `ATTACHMENT_PROXY_SECRET`, encoded as URL-safe base64.
 *   - `expiresAt` is a unix-seconds timestamp. We deliberately set this
 *     well into the future (default 60 days) — the goal isn't to expire
 *     access, it's to defend the bucket from leaked URLs. The actual
 *     R2 URL we redirect to expires in ~5 minutes regardless.
 *   - The userId is included so even if a sig leaks across users, it
 *     still won't grant access to someone else's Drive objects.
 *
 *   We don't depend on the framework's CSRF or session for these URLs
 *   because they're consumed by OpenAI's downloader, not the browser.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

import { serverEnv } from "@/env";

const SIG_FIELD = "sig";
const EXPIRES_FIELD = "exp";
const USER_FIELD = "u";
const TENANT_FIELD = "t";

/**
 * Which bytes the proxy serves for the object — NOT part of the signature.
 *
 * The default (no param, or anything unrecognised) is the `model` variant:
 * what a vision provider can take. For an image over a provider's hard
 * limits that is a downscaled rendition (drive/model-rendition.ts); for
 * everything else it is the original. `original` always serves the stored
 * bytes untouched — what the runtime stages into the agent workspace, where
 * the user expects the file they uploaded.
 *
 * Unsigned on purpose: URLs already stamped into message histories carry no
 * param and must keep working (they are exactly the ones replayed to the
 * provider, so they get the model variant), and the param grants nothing the
 * signature doesn't — both variants are derived from the same object under
 * the same claims.
 */
const VARIANT_FIELD = "variant";

export type AttachmentVariant = "model" | "original";

const DEFAULT_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 60; // 60 days

export type AttachmentProxyClaims = {
  objectId: string;
  userId: string;
  tenantId: string;
};

type SignedProxyUrl = {
  url: string;
  expiresAt: number;
};

/** The variant a proxy request asks for; unknown values mean `model`. */
export function readAttachmentVariant(searchParams: URLSearchParams): AttachmentVariant {
  return searchParams.get(VARIANT_FIELD) === "original" ? "original" : "model";
}

/**
 * The same signed URL, asking for a different variant. The signature covers
 * none of this, so the result verifies exactly like `url` does.
 */
export function withAttachmentVariant(url: string, variant: AttachmentVariant): string {
  const parsed = new URL(url);
  if (variant === "original") {
    parsed.searchParams.set(VARIANT_FIELD, variant);
  } else {
    parsed.searchParams.delete(VARIANT_FIELD);
  }
  return parsed.toString();
}

/**
 * Mint a signed proxy URL pointing at `/api/attachments/<objectId>`.
 *
 * Returns `null` when the secret isn't configured. Callers should treat
 * that as a signal to fall back to direct R2 URLs (typical in dev).
 */
export function signAttachmentProxyUrl(input: {
  appUrl: string;
  claims: AttachmentProxyClaims;
  ttlSeconds?: number;
}): SignedProxyUrl | null {
  const env = serverEnv();
  if (!env.attachmentProxySecret) return null;

  const ttl = input.ttlSeconds ?? DEFAULT_TOKEN_TTL_SECONDS;
  const expiresAt = Math.floor(Date.now() / 1000) + ttl;
  const sig = computeSignature({
    secret: env.attachmentProxySecret,
    claims: input.claims,
    expiresAt,
  });

  const base = input.appUrl.replace(/\/+$/, "");
  const path = `/api/attachments/${encodeURIComponent(input.claims.objectId)}`;
  const params = new URLSearchParams({
    [EXPIRES_FIELD]: String(expiresAt),
    [USER_FIELD]: input.claims.userId,
    [TENANT_FIELD]: input.claims.tenantId,
    [SIG_FIELD]: sig,
  });
  return {
    url: `${base}${path}?${params.toString()}`,
    expiresAt,
  };
}

/**
 * Validate the query params on an incoming proxy URL and return the
 * embedded claims when they pass. Returns a structured error code on
 * any failure so the route handler can emit a useful response.
 */
export function verifyAttachmentProxyUrl(input: {
  objectId: string;
  searchParams: URLSearchParams;
}):
  | { ok: true; claims: AttachmentProxyClaims }
  | { ok: false; reason: "not_configured" | "missing" | "expired" | "bad_signature" } {
  const env = serverEnv();
  if (!env.attachmentProxySecret) return { ok: false, reason: "not_configured" };

  const expiresAtRaw = input.searchParams.get(EXPIRES_FIELD);
  const userId = input.searchParams.get(USER_FIELD);
  const tenantId = input.searchParams.get(TENANT_FIELD);
  const providedSig = input.searchParams.get(SIG_FIELD);
  if (!expiresAtRaw || !userId || !tenantId || !providedSig) {
    return { ok: false, reason: "missing" };
  }
  const expiresAt = Number.parseInt(expiresAtRaw, 10);
  if (!Number.isFinite(expiresAt)) return { ok: false, reason: "missing" };
  if (expiresAt < Math.floor(Date.now() / 1000)) {
    return { ok: false, reason: "expired" };
  }

  const claims: AttachmentProxyClaims = {
    objectId: input.objectId,
    userId,
    tenantId,
  };
  const expected = computeSignature({
    secret: env.attachmentProxySecret,
    claims,
    expiresAt,
  });
  if (!safeEqualB64Url(providedSig, expected)) {
    return { ok: false, reason: "bad_signature" };
  }
  return { ok: true, claims };
}

function computeSignature(input: {
  secret: string;
  claims: AttachmentProxyClaims;
  expiresAt: number;
}): string {
  const payload = `${input.claims.objectId}.${input.claims.userId}.${input.claims.tenantId}.${input.expiresAt}`;
  const buf = createHmac("sha256", input.secret).update(payload).digest();
  return base64UrlEncode(buf);
}

function base64UrlEncode(value: Buffer): string {
  return value
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function safeEqualB64Url(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  // Both inputs are already URL-safe base64 strings of equal length, so
  // converting them back to bytes for a constant-time compare is safe.
  const bufA = Buffer.from(a, "base64");
  const bufB = Buffer.from(b, "base64");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}
