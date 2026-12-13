/**
 * How long Agent OS may keep what the YouTube connection brought in, and when
 * it must go (docs/data-deletion.md, "YouTube"). The rules are YouTube's, from
 * the API Services Developer Policies (III.D.2, III.E.4); this file is where
 * they become numbers. No server imports, so the numbers are tested as written.
 */

/** Every YouTube tool: what a disconnect, a revoked consent or a request removes. */
export const YOUTUBE_TOOL_PREFIXES = ["youtube_"] as const;

/**
 * The tools whose stored results age out. Everything except analytics:
 * Analytics API data may be kept as long as the consent stands (III.E.4(b)),
 * while other authorized data (video details, comments) may be stored for no
 * longer than 30 days and must then be refreshed or deleted (III.E.4(c)).
 * A result that mixes the two (a video's details with its view count) ages
 * out with the stricter rule.
 */
export const YOUTUBE_AGED_TOOL_PREFIXES = [
  "youtube_channel",
  "youtube_videos",
  "youtube_upload",
  "youtube_update_video",
  "youtube_delete_video",
  "youtube_comment",
] as const;

/** The longest a stored result of those tools may get. */
export const YOUTUBE_MAX_STORED_DAYS = 30;

/** How often each connected agent's old results are removed. */
export const YOUTUBE_AGING_INTERVAL_DAYS = 7;

/**
 * A stored consent is re-checked when its token has not been refreshed for
 * this long. The policy asks for at least every 30 days; a week finds a
 * consent revoked in the Google account well inside the 30 days we then have
 * to delete what it covered.
 */
export const YOUTUBE_CONSENT_RECHECK_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What a weekly aging pass removes: results older than 23 days. A result
 * that is 22 days old today is caught by next week's pass at 29, so nothing
 * reaches 30.
 */
export function youtubeAgingCutoff(now: Date = new Date()): string {
  return new Date(now.getTime() - (YOUTUBE_MAX_STORED_DAYS - YOUTUBE_AGING_INTERVAL_DAYS) * DAY_MS).toISOString();
}

/** Has this connection's token gone unrefreshed long enough to check it? */
export function youtubeConsentCheckDue(lastRefreshedAt: string | null, now: Date = new Date()): boolean {
  if (!lastRefreshedAt) return true;
  const at = Date.parse(lastRefreshedAt);
  return !Number.isFinite(at) || now.getTime() - at >= YOUTUBE_CONSENT_RECHECK_DAYS * DAY_MS;
}

/**
 * Whether disconnecting may revoke the token at Google.
 *
 * Google revokes a person's whole grant to an OAuth client, not one token:
 * every other connection that person made through the same client stops
 * working. YouTube has its own client, so the only thing that can share the
 * grant is another YouTube connection of the same Google account (the same
 * person connected a second agent). Then only our copy of the tokens goes.
 */
export function mayRevokeYoutubeGrant(input: { otherYoutubeConnections: number }): boolean {
  return input.otherYoutubeConnections === 0;
}
