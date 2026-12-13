/**
 * Pure helpers for the per-agent `tiktok` connection (src/lib/serverless/
 * tiktok-oauth.ts): the scope list, the granted-scope check, and the stored
 * token's shape. No I/O, so the tests and the server share one definition.
 */

/**
 * What the TikTok card asks for, and what each tool needs:
 *   user.info.basic    name and avatar (added to every Login Kit app)
 *   user.info.profile  @username, bio, verified
 *   user.info.stats    follower, following, like and video counts
 *   video.list         the account's public videos and their numbers
 *   video.publish      post a video (Direct Post)
 *   video.upload       send a video to the person's TikTok inbox as a draft
 * The exact list is what the TikTok app review justifies; a scope the tools
 * don't use must be removed there too (TikTok rejects unused scopes).
 */
export const TIKTOK_SCOPES = [
  "user.info.basic",
  "user.info.profile",
  "user.info.stats",
  "video.list",
  "video.publish",
  "video.upload",
] as const;

/** What the control plane keeps (encrypted) for one agent's TikTok connection. */
export type TiktokStoredToken = {
  /** Rotates on every refresh: the old one stops working. */
  refresh_token: string;
  access_token: string;
  /** Seconds the access token lives, from `tokens_issued_at`. */
  expires_in: number;
  /** Seconds the refresh token lives, from `tokens_issued_at`. */
  refresh_expires_in: number;
  tokens_issued_at: number;
  /**
   * When the person signed in (ms). A refresh keeps it, unlike
   * `tokens_issued_at`: it is what a removal at TikTok is dated against.
   */
  signed_in_at?: number;
  /** The scopes the person granted, comma-separated as TikTok reports them. */
  scope: string;
  /** TikTok's id for this account under our app. The webhook names it. */
  open_id: string;
  username: string | null;
  display_name: string | null;
  /** The app the tokens belong to; another app's tokens can't be refreshed. */
  client_key: string;
};

export function grantedTiktokScopes(scope: string | null | undefined): string[] {
  return (scope ?? "")
    .split(/[,\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * TikTok lets a person switch individual permissions off on its sign-in
 * screen. Every tool would then fail one by one, so a sign-in that left any
 * out is refused with the list, and the person connects again.
 */
export function tiktokScopeProblem(scope: string | null | undefined): string | null {
  const granted = new Set(grantedTiktokScopes(scope));
  const missing = TIKTOK_SCOPES.filter((needed) => !granted.has(needed));
  if (missing.length === 0) return null;
  return `TikTok's sign-in left out ${missing.length === 1 ? "a permission" : "some permissions"} this agent needs (${missing.join(", ")}). Connect again and leave every permission switched on.`;
}
