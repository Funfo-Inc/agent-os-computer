import { TIKTOK_TRANSFER_TTL_MS } from "@/lib/tiktok/transfer";
import type { R2ListPage } from "@/lib/r2/list-objects-xml";

import { WORKSPACE_FILE_RELAY_PREFIX } from "./workspace-file-relay-keys";

/**
 * Expire workspace-file relay objects (see workspace-file-relay-keys.ts).
 *
 * The control plane never learns when a browser finished pulling a relayed
 * file from R2 — it only hands out a presigned GET — so relay objects are
 * bounded by age, not by a completion event. An hour comfortably covers a
 * preview followed by a download of the same file (the served key is
 * content-addressed, so the second request finds the object already there),
 * a slow connection, and a retry, while keeping the prefix from accumulating.
 *
 * Pure: R2 access comes in through `deps` so the selection logic is
 * unit-tested; the cron route wires the real client.
 */
export const WORKSPACE_FILE_RELAY_TTL_MS = 60 * 60 * 1000;

/** Upper bound on listing pages per sweep so one cron run always finishes. */
const MAX_PAGES = 50;
const DELETE_CONCURRENCY = 16;

export type WorkspaceFileRelaySweepDeps = {
  list: (prefix: string, continuationToken: string | null) => Promise<R2ListPage>;
  remove: (key: string) => Promise<void>;
  now?: () => number;
  ttlMs?: number;
};

export type WorkspaceFileRelaySweepTally = {
  scanned: number;
  deleted: number;
  pages: number;
  /** True when MAX_PAGES was hit before the prefix was exhausted. */
  truncated: boolean;
  errors: string[];
};

export async function sweepWorkspaceFileRelays(
  deps: WorkspaceFileRelaySweepDeps,
): Promise<WorkspaceFileRelaySweepTally> {
  const now = deps.now ?? Date.now;
  const timestamp = now();
  const cutoff = timestamp - (deps.ttlMs ?? WORKSPACE_FILE_RELAY_TTL_MS);
  const tally: WorkspaceFileRelaySweepTally = {
    scanned: 0,
    deleted: 0,
    pages: 0,
    truncated: false,
    errors: [],
  };
  let token: string | null = null;
  for (;;) {
    if (tally.pages >= MAX_PAGES) {
      tally.truncated = true;
      break;
    }
    let page: R2ListPage;
    try {
      page = await deps.list(WORKSPACE_FILE_RELAY_PREFIX, token);
    } catch (error) {
      tally.errors.push(`list: ${error instanceof Error ? error.message : String(error)}`);
      break;
    }
    tally.pages += 1;
    tally.scanned += page.objects.length;
    const expired = page.objects.filter(
      (object) =>
        object.key.startsWith(WORKSPACE_FILE_RELAY_PREFIX) &&
        Number.isFinite(object.lastModified.getTime()) &&
        object.lastModified.getTime() < (object.key.split("/")[3] === "tiktok" ? timestamp - TIKTOK_TRANSFER_TTL_MS : cutoff),
    );
    for (let i = 0; i < expired.length; i += DELETE_CONCURRENCY) {
      const batch = expired.slice(i, i + DELETE_CONCURRENCY);
      const results = await Promise.allSettled(batch.map((object) => deps.remove(object.key)));
      results.forEach((result, index) => {
        if (result.status === "fulfilled") {
          tally.deleted += 1;
        } else {
          const reason = result.reason;
          tally.errors.push(
            `delete ${batch[index].key}: ${reason instanceof Error ? reason.message : String(reason)}`,
          );
        }
      });
    }
    if (!page.isTruncated || !page.nextContinuationToken) break;
    token = page.nextContinuationToken;
  }
  return tally;
}
