/**
 * Pure helpers for the per-agent `youtube` connection (src/lib/serverless/
 * youtube-oauth.ts): the scope list, the granted-scope check, and the stored
 * token's shape. No I/O, so the tests and the server share one definition.
 */

/** Everything the tools do on the channel: upload, edit, delete, thumbnails, playlists, comments. */
export const YOUTUBE_REQUIRED_SCOPE = "https://www.googleapis.com/auth/youtube.force-ssl";

/** The channel's numbers (YouTube Analytics API). */
export const YOUTUBE_ANALYTICS_SCOPE = "https://www.googleapis.com/auth/yt-analytics.readonly";

/**
 * What the YouTube card asks Google for. Two YouTube scopes, both "sensitive"
 * (not restricted), so Google's verification needs no security assessment;
 * `openid email` name the account on the card. The exact list is what the
 * Google verification submission justifies — keep docs/plans/
 * app-verification.md in step when it changes.
 */
export const YOUTUBE_SCOPES = ["openid", "email", YOUTUBE_REQUIRED_SCOPE, YOUTUBE_ANALYTICS_SCOPE] as const;

/** What the control plane keeps (encrypted) for one agent's YouTube connection. */
export type YoutubeStoredToken = {
  refresh_token: string;
  access_token: string;
  /** Seconds the access token lives, from `tokens_issued_at`. */
  expires_in: number;
  tokens_issued_at: number;
  /** The scopes Google actually granted, as it reported them. */
  scope: string;
  /** The channel the token acts as (`UC…`) — for a brand account, the one picked at sign-in. */
  channel_id: string;
  channel_title: string | null;
  email: string | null;
  /** The OAuth client that issued the refresh token — it only refreshes with that client. */
  client_id: string;
};

/**
 * Null when the grant can run the channel; otherwise why not. Google's consent
 * lets people untick individual permissions, so the granted list is checked
 * instead of trusted. Analytics alone missing is allowed: everything but
 * `youtube_analytics` works, and that tool says to reconnect.
 */
export function youtubeScopeProblem(granted: string): string | null {
  const scopes = new Set(granted.split(/[\s,]+/).filter(Boolean));
  if (!scopes.has(YOUTUBE_REQUIRED_SCOPE) && !scopes.has("https://www.googleapis.com/auth/youtube")) {
    return "Google signed you in, but the box allowing Agent OS to manage your YouTube videos and comments was left unticked. Connect again and leave it ticked.";
  }
  return null;
}
