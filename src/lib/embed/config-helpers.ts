import { randomBytes } from "node:crypto";

/**
 * Pure helpers for the per-workspace embed config. Kept free of
 * `server-only`/`supabaseAdmin` so they can be unit-tested (config.test.ts) and
 * reused client-side (the Settings → Embed origin validation). The DB-touching
 * loader lives in `./config.ts`, which re-exports everything here.
 *
 * See docs/plans/workspace-embed-settings.md.
 */

/**
 * The resolved embed config for one workspace, as the provision/render/agents
 * paths and the Settings API consume it. `secret` is already decrypted (null
 * when unset or undecryptable); `allowedOrigins` is the stored list exactly.
 */
export type EmbedConfig = {
  tenantId: string;
  tenantSlug: string;
  tenantName: string | null;
  enabled: boolean;
  secret: string | null;
  secretGeneratedAt: string | null;
  allowedOrigins: string[];
};

/** Prefix that tags a generated embed signing secret. */
export const EMBED_SECRET_PREFIX = "emb_";

/**
 * A fresh HMAC signing secret. High-entropy, URL-safe, and self-describing via
 * the `emb_` prefix (so a leaked value is recognisable in logs/support).
 */
export function generateEmbedSecret(): string {
  return `${EMBED_SECRET_PREFIX}${randomBytes(32).toString("base64url")}`;
}

/**
 * Mask a secret for display: the `emb_XXXX` head stays legible (so integrators
 * can tell two secrets apart) and the tail is elided. Short/empty values are
 * fully bulleted. The API's `?reveal=1` path returns the real value.
 */
export function maskSecret(secret: string | null | undefined): string {
  if (!secret) return "";
  if (secret.length <= 12) return "•".repeat(secret.length);
  return `${secret.slice(0, 8)}…${secret.slice(-4)}`;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/**
 * Validate + normalise a framing origin. Accepts an origin only (scheme + host
 * + optional port) — no path, query, fragment, wildcard, or credentials. HTTPS
 * is required except for localhost. Returns the canonical `origin` string
 * (lower-cased host, no trailing slash) or throws with a human-readable reason
 * (both the API and the UI surface the message).
 */
export function normalizeOrigin(input: string): string {
  const raw = (input ?? "").trim();
  if (!raw) throw new Error("Origin can't be empty.");
  if (raw.includes("*")) {
    throw new Error("Wildcards aren't allowed — list each exact origin.");
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`"${raw}" is not a valid origin (expected e.g. https://app.example.com).`);
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Origin must use http or https.");
  }
  if (url.username || url.password) {
    throw new Error("Origin must not include credentials.");
  }
  if ((url.pathname && url.pathname !== "/") || url.search || url.hash) {
    throw new Error("Use an origin only — no path, query, or fragment.");
  }

  const host = url.hostname.toLowerCase();
  const isLocal = LOCAL_HOSTS.has(host) || host.endsWith(".localhost");
  if (url.protocol !== "https:" && !isLocal) {
    throw new Error("Non-localhost origins must use https.");
  }

  return url.origin;
}

/** True if `input` is a valid framing origin (never throws — for UI hints). */
export function isValidOrigin(input: string): boolean {
  try {
    normalizeOrigin(input);
    return true;
  } catch {
    return false;
  }
}

/**
 * Dev-only localhost framing origins, auto-appended so the app can frame a local
 * workspace (e.g. an inline preview) with zero config. Empty in production.
 * (The edge proxy keeps its own copy for CSP.)
 */
export function devLocalhostOrigins(): string[] {
  return process.env.NODE_ENV !== "production"
    ? ["http://localhost:3000", "http://127.0.0.1:3000"]
    : [];
}
