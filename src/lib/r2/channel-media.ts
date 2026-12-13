import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Channel-media offload: durable R2 copies of the images/files that flow
 * through messaging channels (Lark, LINE, …).
 *
 * The runtime saves inbound channel media into the agent workspace (the copy
 * agents work on with their file tools) and ALSO uploads the bytes here so a
 * stable, non-expiring link survives runtime recreate — the workspace volume
 * does not. Outbound, LINE can only deliver an image as a public HTTPS URL
 * (`originalContentUrl`), and this key space + the signed public variant of
 * the serving URL is where that URL comes from.
 *
 * Key layout (mirrors `browser-screenshots/…`): the month segment lets an R2
 * lifecycle rule expire old prefixes wholesale; the uuid keeps paths
 * unguessable.
 *
 *   channel-media/<tenantId>/<yyyy-mm>/<uuid>.<ext>
 *
 * Serving (`GET /api/channel-media/<tenantId>/<period>/<file>`) has two modes:
 *   - member: signed-in workspace member, 302 → short-lived presigned GET
 *     (the mode used by the links noted into message text);
 *   - public: `?exp&sig` HMAC query (signed here, `ATTACHMENT_PROXY_SECRET`),
 *     bytes streamed — no cookies, no redirect, so external fetchers like
 *     LINE's clients can consume it. Like the attachment proxy, the long TTL
 *     defends the bucket from leaked URLs rather than expiring access.
 */

/** Mime → key extension. Unknown types store as `.bin`. */
const CHANNEL_MEDIA_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "application/pdf": "pdf",
  "video/mp4": "mp4",
  // Reels from an iPhone (`instagram_post`): Instagram takes MOV as it is.
  "video/quicktime": "mov",
  "audio/aac": "aac",
  "audio/x-m4a": "m4a",
  "audio/mpeg": "mp3",
  // `video_generate` reference sounds — the video service fetches them by URL.
  "audio/wav": "wav",
};

export function channelMediaExtension(contentType: string): string {
  return CHANNEL_MEDIA_EXTENSIONS[contentType.split(";")[0]!.trim().toLowerCase()] ?? "bin";
}

/** Path claims a public signature covers — one specific object, bounded time. */
export type ChannelMediaClaims = {
  tenantId: string;
  period: string;
  file: string;
  /** Unix epoch seconds after which the signature is rejected. */
  exp: number;
};

// 60 days, matching the attachment proxy: the point is bucket defense, not
// access expiry — LINE messages are viewed long after they are sent.
export const CHANNEL_MEDIA_PUBLIC_TTL_SECONDS = 60 * 60 * 24 * 60;

function payload(claims: ChannelMediaClaims): string {
  // `|` delimiter + fixed prefix keep this signature domain-separated from the
  // attachment proxy's `${objectId}.${userId}.…` payloads under the same secret.
  return `channel-media|${claims.tenantId}|${claims.period}|${claims.file}|${claims.exp}`;
}

function base64UrlEncode(value: Buffer): string {
  return value
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export function signChannelMedia(claims: ChannelMediaClaims, secret: string): string {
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

export type ChannelMediaVerifyResult =
  | { ok: true }
  | { ok: false; reason: "expired" | "bad_signature" };

/** `nowSeconds` is injectable for tests; defaults to wall-clock. */
export function verifyChannelMedia(
  claims: ChannelMediaClaims,
  signature: string,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): ChannelMediaVerifyResult {
  if (claims.exp < nowSeconds) return { ok: false, reason: "expired" };
  if (!safeEqualB64Url(signature, signChannelMedia(claims, secret))) {
    return { ok: false, reason: "bad_signature" };
  }
  return { ok: true };
}

export function channelMediaKey(tenantId: string, period: string, file: string): string {
  return `channel-media/${tenantId}/${period}/${file}`;
}

export function channelMediaPath(tenantId: string, period: string, file: string): string {
  return `/api/channel-media/${tenantId}/${period}/${file}`;
}

/** The `?exp&sig` variant of the serving path that needs no session. */
export function publicChannelMediaPath(claims: ChannelMediaClaims, secret: string): string {
  const params = new URLSearchParams({
    exp: String(claims.exp),
    sig: signChannelMedia(claims, secret),
  });
  return `${channelMediaPath(claims.tenantId, claims.period, claims.file)}?${params.toString()}`;
}
