import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Per-tenant LLM proxy token codec.
 *
 * Historically every tenant runtime received the same platform-wide
 * `LLM_PROXY_TOKEN`, so one compromised runtime leaked a credential shared by
 * the whole fleet, with no way to attribute or revoke a single tenant. These
 * tokens replace it with a value the proxy can verify OFFLINE using the
 * shared secret it already holds:
 *
 *   lpt1.<tenantId>.<base64url(HMAC-SHA256(signingKey, `${tenantId}:${generation}`))>
 *
 * - `signingKey` is the existing platform `LLM_PROXY_TOKEN` — both the control
 *   plane and the proxy already hold it, so no new secret distribution.
 * - `generation` is a per-tenant integer (see `llm-proxy-tokens.ts`). Bumping
 *   it revokes every previously minted token for that tenant without touching
 *   any other tenant. Offline verification cannot see generation bumps, so the
 *   proxy should either call the introspection endpoint on cache miss or cap
 *   its verification cache TTL.
 *
 * This module is pure (no env, no DB) so it can be unit-tested and, if needed,
 * vendored by the proxy implementation verbatim.
 */

export const LLM_PROXY_TOKEN_PREFIX = "lpt1";

/** tenantId is a UUID; keep the charset strict so parsing stays unambiguous. */
const TENANT_ID_PATTERN = /^[0-9a-fA-F-]{36}$/;
const MAC_PATTERN = /^[A-Za-z0-9_-]{43}$/; // base64url SHA-256, no padding

function mac(signingKey: string, tenantId: string, generation: number): Buffer {
  return createHmac("sha256", signingKey)
    .update(`${tenantId}:${generation}`)
    .digest();
}

export function deriveLlmProxyToken(opts: {
  signingKey: string;
  tenantId: string;
  generation: number;
}): string {
  if (!opts.signingKey) throw new Error("deriveLlmProxyToken: signingKey is required");
  if (!TENANT_ID_PATTERN.test(opts.tenantId)) {
    throw new Error("deriveLlmProxyToken: tenantId must be a UUID");
  }
  if (!Number.isInteger(opts.generation) || opts.generation < 0) {
    throw new Error("deriveLlmProxyToken: generation must be a non-negative integer");
  }
  const digest = mac(opts.signingKey, opts.tenantId, opts.generation).toString("base64url");
  return `${LLM_PROXY_TOKEN_PREFIX}.${opts.tenantId}.${digest}`;
}

export type ParsedLlmProxyToken = { tenantId: string; macBase64Url: string };

/** Structural parse only — does NOT verify the MAC. */
export function parseLlmProxyToken(token: string): ParsedLlmProxyToken | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [prefix, tenantId, macBase64Url] = parts;
  if (prefix !== LLM_PROXY_TOKEN_PREFIX) return null;
  if (!TENANT_ID_PATTERN.test(tenantId)) return null;
  if (!MAC_PATTERN.test(macBase64Url)) return null;
  return { tenantId, macBase64Url };
}

/**
 * Verify a parsed token against the expected generation. Constant-time on the
 * MAC comparison; returns false (never throws) on any mismatch.
 */
export function verifyLlmProxyToken(opts: {
  signingKey: string;
  token: string;
  generation: number;
}): ParsedLlmProxyToken | null {
  if (!opts.signingKey) return null;
  if (!Number.isInteger(opts.generation) || opts.generation < 0) return null;
  const parsed = parseLlmProxyToken(opts.token);
  if (!parsed) return null;
  const expected = mac(opts.signingKey, parsed.tenantId, opts.generation);
  let presented: Buffer;
  try {
    presented = Buffer.from(parsed.macBase64Url, "base64url");
  } catch {
    return null;
  }
  if (presented.length !== expected.length) return null;
  return timingSafeEqual(presented, expected) ? parsed : null;
}
