import type { R2ListPage } from "@/lib/r2/list-objects-xml";

/** Reclaim failed uploads, replaced versions, and membership-cascade orphans.
 * A day's grace protects uploads awaiting their DB commit. Publication keys
 * are immutable, so an old unreferenced key can never become live again. */
export async function sweepPublicFileSnapshots(deps: {
  list: (token: string | null) => Promise<R2ListPage>;
  referenced: (keys: string[]) => Promise<Set<string>>;
  remove: (key: string) => Promise<void>;
  now?: number;
  /** Which keys are snapshots. Agent file links (`file-links/<tenant>/<id>`) reuse this sweep. */
  keyPattern?: RegExp;
}) {
  const keyPattern = deps.keyPattern ?? /^public-files\/[^/]+\/[^/]+$/;
  const cutoff = (deps.now ?? Date.now()) - 24 * 60 * 60 * 1000;
  const tally = { scanned: 0, deleted: 0, truncated: false, errors: [] as string[] };
  let token: string | null = null;
  const seen = new Set<string>();
  for (let pageNumber = 0; pageNumber < 50; pageNumber++) {
    try {
      const page = await deps.list(token);
      tally.scanned += page.objects.length;
      const candidates = page.objects.filter(object => keyPattern.test(object.key) && object.lastModified.getTime() < cutoff);
      for (let offset = 0; offset < candidates.length; offset += 100) {
        const keys = candidates.slice(offset, offset + 100).map(object => object.key);
        const live = await deps.referenced(keys); // Fail closed on ANY DB error.
        for (const key of keys) {
          if (live.has(key)) continue;
          try { await deps.remove(key); tally.deleted++; }
          catch { tally.errors.push("Could not remove a file snapshot."); }
        }
      }
      if (!page.isTruncated) return tally;
      token = page.nextContinuationToken;
      if (!token || seen.has(token)) throw new Error("Incomplete snapshot listing.");
      seen.add(token);
    } catch {
      tally.errors.push("Could not complete file snapshot cleanup.");
      return tally;
    }
  }
  tally.truncated = true;
  return tally;
}
