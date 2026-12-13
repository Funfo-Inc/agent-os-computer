import { createHash, createHmac, randomBytes } from "node:crypto";

/**
 * A client's credentials (docs/client-api.md): the access key its server
 * sends as `Authorization: Bearer …`, and the secret we sign its events with.
 *
 * A key is random, so its SHA-256 is all we keep: a lookup by hash finds the
 * key's row, and the stored value can't be turned back into the key. The
 * signing secret has to be used again on every event, so it is kept encrypted
 * (src/lib/serverless/crypto.ts).
 *
 * Pure node module on purpose, with no `server-only` and no `@/` alias: the
 * staff script (scripts/client-api.mts) imports it too.
 */

export type ClientKeyMode = "test" | "live";

const KEY = /^aos_(test|live)_[0-9a-f]{48}$/;

/** `aos_test_…` or `aos_live_…`. Shown to the client once. */
export function generateClientKey(mode: ClientKeyMode): string {
  return `aos_${mode}_${randomBytes(24).toString("hex")}`;
}

/** The mode a well-formed key names, or null for anything else. */
export function clientKeyMode(key: string): ClientKeyMode | null {
  const match = KEY.exec(key);
  return match ? (match[1] as ClientKeyMode) : null;
}

export function hashClientKey(key: string): string {
  return createHash("sha256").update(key, "utf8").digest("hex");
}

/** Enough of a key to tell it from the client's other keys, never enough to use it. */
export function clientKeyPrefix(key: string): string {
  return key.slice(0, 16);
}

/** The token of an `Authorization: Bearer …` header. */
export function bearerToken(header: string | null | undefined): string | null {
  if (typeof header !== "string") return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match ? match[1]! : null;
}

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(24).toString("hex")}`;
}

export const SIGNATURE_HEADER = "X-AgentOS-Signature";

/** How far a receiver's clock may be from the signature's timestamp. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

/**
 * The signature of one event: HMAC-SHA256 over `<timestamp>.<raw body>`, in
 * lowercase hex. The timestamp is seconds since the epoch, and rides in the
 * header beside the signature so the receiver can refuse an old one.
 */
export function signEventBody(secret: string, timestamp: number, rawBody: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${rawBody}`, "utf8").digest("hex");
}

export function signatureHeader(secret: string, timestamp: number, rawBody: string): string {
  return `t=${timestamp},v1=${signEventBody(secret, timestamp, rawBody)}`;
}
