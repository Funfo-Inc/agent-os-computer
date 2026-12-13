import { listAllStorageObjects, type ListStorageObjects } from "./cloud-usage-core";

export type PurgePrefixesResult = {
  deleted: number;
  failed: number;
  /** Prefixes whose listing failed, so their objects were not even tried. */
  unlisted: string[];
};

/**
 * Delete every object under each prefix. Best-effort like the rest of the
 * tenant purge: a failed delete or listing is counted and logged, never
 * thrown, so one R2 hiccup can't block a workspace deletion. A re-run picks
 * up whatever is left.
 */
export async function purgeStoragePrefixes(
  prefixes: string[],
  deps: { list: ListStorageObjects; remove: (key: string) => Promise<void> },
  concurrency = 8,
): Promise<PurgePrefixesResult> {
  const result: PurgePrefixesResult = { deleted: 0, failed: 0, unlisted: [] };
  for (const prefix of prefixes) {
    let keys: string[];
    try {
      keys = (await listAllStorageObjects(prefix, deps.list)).map((object) => object.key);
    } catch (err) {
      result.unlisted.push(prefix);
      console.warn(`[purgeStoragePrefixes] listing ${prefix} failed`, err);
      continue;
    }
    for (let i = 0; i < keys.length; i += concurrency) {
      const outcomes = await Promise.allSettled(keys.slice(i, i + concurrency).map((key) => deps.remove(key)));
      for (const outcome of outcomes) {
        if (outcome.status === "fulfilled") {
          result.deleted += 1;
        } else {
          result.failed += 1;
          console.warn(`[purgeStoragePrefixes] delete under ${prefix} failed`, outcome.reason);
        }
      }
    }
  }
  return result;
}
