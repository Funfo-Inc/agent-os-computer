import type { R2ListPage, R2ListedObject } from "@/lib/r2/list-objects-xml";

export type CloudStorageBreakdown = {
  drive: number;
  logBackups: number;
  traces: number;
  other: number;
};

export type CloudStorageUsage = {
  usedBytes: number;
  breakdown: CloudStorageBreakdown;
  measuredAt: string;
};

export type CloudStorageSummary = {
  usedBytes: number | null;
  breakdown: CloudStorageBreakdown | null;
  measuredAt: string | null;
};

export type ListStorageObjects = (options: {
  prefix: string;
  continuationToken?: string | null;
}) => Promise<R2ListPage>;

/** Never silently truncate a tenant at the object store's 1,000-key page. */
export async function listAllStorageObjects(prefix: string, list: ListStorageObjects): Promise<R2ListedObject[]> {
  const objects = new Map<string, R2ListedObject>();
  const tokens = new Set<string>();
  let continuationToken: string | null = null;
  do {
    const page = await list({ prefix, continuationToken });
    for (const object of page.objects) {
      if (!object.key.startsWith(prefix)) throw new Error("Object outside requested storage prefix");
      if (!Number.isSafeInteger(object.size) || object.size < 0) throw new Error("Invalid object size");
      objects.set(object.key, object);
    }
    if (!page.isTruncated) break;
    continuationToken = page.nextContinuationToken;
    if (!continuationToken || tokens.has(continuationToken)) throw new Error("Incomplete storage listing");
    tokens.add(continuationToken);
  } while (true);
  return [...objects.values()];
}

export function cloudStoragePrefixes(tenantId: string, slug: string) {
  return [
    `tenants/${tenantId}/`,
    `background-run-logs/${slug}/`,
    `observability/${slug}/`,
    `browser-screenshots/${tenantId}/`,
    `channel-media/${tenantId}/`,
    `relay/${tenantId}/`,
    `public-files/${tenantId}/`,
    `file-links/${tenantId}/`,
    // Files sent with a message from another app (src/lib/client-api/file-rules.ts), kept a week.
    `client-files/${tenantId}/`,
  ];
}

/** Physical stored bytes, including trash and unindexed objects, counted once. */
export async function measureCloudStorage(
  tenantId: string,
  slug: string,
  list: ListStorageObjects,
  extraObjects: { key: string; size: number }[] = [],
): Promise<CloudStorageUsage> {
  const pages = await Promise.all(cloudStoragePrefixes(tenantId, slug).map(prefix => listAllStorageObjects(prefix, list)));
  const objects = new Map([...pages.flat(), ...extraObjects].map(object => [object.key, object]));
  const breakdown: CloudStorageBreakdown = { drive: 0, logBackups: 0, traces: 0, other: 0 };
  for (const object of objects.values()) {
    if (!Number.isSafeInteger(object.size) || object.size < 0) throw new Error("Invalid object size");
    const category = object.key.startsWith(`tenants/${tenantId}/drive/`) ? "drive"
      : object.key.startsWith(`background-run-logs/${slug}/`) ? "logBackups"
      : object.key.startsWith(`observability/${slug}/`) ? "traces" : "other";
    breakdown[category] += object.size;
  }
  return { usedBytes: Object.values(breakdown).reduce((a, b) => a + b, 0), breakdown, measuredAt: new Date().toISOString() };
}

/** Unknown usage must never permit a quota decrease. */
export function minimumCloudStorageCapGb(usedBytes: number | null): number | null {
  return usedBytes === null ? null : Math.ceil(usedBytes / 1024 ** 3);
}
