import type { AgentOsRelease } from "@/lib/release-notes";

// Kept apart from the catalog in release-notes.ts so the dialog can read the
// day count without pulling every note into the browser bundle.

/** How many days the Release history dialog reaches back. */
export const RELEASE_HISTORY_DAYS = 30;

/**
 * The part of the history the dialog shows: the last `days` days, counted back
 * from its newest entry rather than from today, so a copy built weeks ago (the
 * Mac app) shows its last month instead of nothing. The catalog keeps every
 * older note: a pinned computer's "Agent computer release notes" still lists
 * each version an update would install.
 */
export function recentReleaseHistory(releases: readonly AgentOsRelease[], days = RELEASE_HISTORY_DAYS): AgentOsRelease[] {
  const newest = releases.reduce<string | null>((max, entry) => max === null || entry.date > max ? entry.date : max, null);
  if (newest === null) return [];
  const cutoff = new Date(Date.parse(`${newest}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
  return releases.filter((entry) => entry.date > cutoff);
}
