// Resolve a Lark sender's directory profile (display name + email) so the
// per-turn channel context block can identify WHO is talking to the agent.
//
// The channel pipeline only knows the sender's open_id (`ou_…`) — the adapter
// frequently cannot resolve a display name (scope-dependent) and never has an
// email. This module asks Lark's contact API directly, authenticating with the
// per-agent channel app's own tenant token (same live env-key pattern as
// lark-attachments.ts, so re-scans/secret patches apply without a restart).
//
// Everything is best-effort: the contact API needs scopes the minted app may
// not have (`contact:user.base:readonly` for the name, additionally
// `contact:user.email:readonly` for the email, and the sender must be inside
// the app's visible scope). Any failure logs once and resolves null — the
// channel context block then simply omits the name/email lines. Results
// (including failures) are cached per app+user so a chatty thread doesn't
// turn every turn into a contact-API call.

import { apiBase, tenantToken } from "./lark-tenant-token.js";
import { larkSecretKeys } from "./channels.js";

export type LarkSenderProfile = {
  name: string | null;
  email: string | null;
};

const PROFILE_TTL_MS = 30 * 60_000;
const FAILURE_TTL_MS = 5 * 60_000;
const FETCH_TIMEOUT_MS = 5_000;

const profileCache = new Map<
  string,
  { profile: LarkSenderProfile | null; expiresAt: number }
>();

/**
 * Parse Lark's `GET /open-apis/contact/v3/users/:open_id` response body.
 * Returns null for API-level errors (non-zero `code`) or unexpected shapes.
 * Prefers `enterprise_email` (the org-assigned address) over the personal
 * `email` field. Exported for tests.
 */
export function parseLarkUserResponse(json: unknown): LarkSenderProfile | null {
  if (!json || typeof json !== "object") return null;
  const body = json as {
    code?: unknown;
    data?: { user?: Record<string, unknown> };
  };
  if (body.code !== 0) return null;
  const user = body.data?.user;
  if (!user || typeof user !== "object") return null;
  const text = (value: unknown): string | null =>
    typeof value === "string" && value.trim() ? value.trim() : null;
  return {
    name: text(user.name),
    email: text(user.enterprise_email) ?? text(user.email),
  };
}

/**
 * Resolve the profile behind a Lark open_id via the agent's channel app.
 * Never throws; null means "unknown" (missing creds, missing scopes, user
 * outside the app's visible scope, network trouble, …).
 */
export async function resolveLarkSenderProfile(options: {
  agentSlug: string;
  openId: string;
}): Promise<LarkSenderProfile | null> {
  try {
    const keys = larkSecretKeys(options.agentSlug);
    // Per-agent creds first, legacy global slot as fallback — the same
    // resolution order the adapter itself uses (channels.ts).
    const appId = process.env[keys.appId] || process.env.LARK_APP_ID;
    const appSecret = process.env[keys.appSecret] || process.env.LARK_APP_SECRET;
    if (!appId || !appSecret) return null;

    const cacheKey = `${appId}:${options.openId}`;
    const cached = profileCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) return cached.profile;

    const base = apiBase(process.env[keys.domain]);
    const token = await tenantToken(base, appId, appSecret);
    const response = await fetch(
      `${base}/open-apis/contact/v3/users/${encodeURIComponent(options.openId)}?user_id_type=open_id`,
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      },
    );
    const json = (await response.json().catch(() => null)) as unknown;
    const profile = parseLarkUserResponse(json);
    if (!profile) {
      // Most likely: missing contact scopes on the channel app, or the user
      // is outside its visible scope. Log the API code once per cache window.
      const code =
        json && typeof json === "object" ? (json as { code?: unknown }).code : undefined;
      console.warn(
        `[lark-user-profile] lookup failed slug=${options.agentSlug} open_id=${options.openId} http=${response.status} code=${String(code ?? "?")} (needs contact:user.base:readonly / contact:user.email:readonly and the user inside the app's visible scope)`,
      );
    }
    profileCache.set(cacheKey, {
      profile,
      expiresAt: Date.now() + (profile ? PROFILE_TTL_MS : FAILURE_TTL_MS),
    });
    return profile;
  } catch (err) {
    console.warn(
      `[lark-user-profile] lookup errored slug=${options.agentSlug} open_id=${options.openId}: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    return null;
  }
}
