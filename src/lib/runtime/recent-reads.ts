/**
 * Share one cloud host management-API read between callers that ask the same
 * question at nearly the same moment.
 *
 * Pure and dependency-free so it can be unit-tested — `client.ts` is
 * `server-only` and cannot be imported from a test.
 *
 * Why: the cloud host's API budget is 1000 requests per hour for the WHOLE team
 * (every workspace, cron, deploy, and every local dev server holding the same
 * token). One load of Settings → Status fans out to four routes that each read
 * the same service — tenant detail, version, size, and the sleep poll — and
 * React's dev double-mount doubles that, so a single page view cost ~13 calls.
 * Collapsing reads that start within a few seconds of each other turns that
 * burst into one call per process.
 *
 * A caller opts in by passing `maxAgeMs > 0`. Decisions that act on the answer
 * (scale, redeploy, resize, the idle sweep) pass 0 and always read fresh; their
 * read still seeds the entry so a display read right after can reuse it.
 * Failed reads are never served — the next caller asks again.
 */

/** How stale a display-only read may be: covers one page load's fan-out. */
export const DISPLAY_READ_MAX_AGE_MS = 5_000;

export type RecentReads<T> = {
  read(key: string, maxAgeMs: number, load: () => Promise<T>): Promise<T>;
  /** Drop the entry after a mutation, so this process never serves the pre-mutation answer. */
  forget(key: string): void;
};

export function createRecentReads<T>(now: () => number = Date.now): RecentReads<T> {
  const entries = new Map<string, { startedAt: number; value: Promise<T> }>();
  return {
    read(key, maxAgeMs, load) {
      const hit = entries.get(key);
      // An in-flight read counts too: concurrent callers share one request.
      if (hit && maxAgeMs > 0 && now() - hit.startedAt < maxAgeMs) return hit.value;
      const entry = { startedAt: now(), value: load() };
      entries.set(key, entry);
      entry.value.catch(() => {
        if (entries.get(key) === entry) entries.delete(key);
      });
      return entry.value;
    },
    forget(key) {
      entries.delete(key);
    },
  };
}
