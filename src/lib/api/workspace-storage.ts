import "server-only";

import {
  isRuntimeAsleepResponse,
  RuntimeAsleepError,
  tenantRuntimeFetch,
} from "@/lib/runtime/client";
import { storageSummary } from "@/lib/files/storage-summary";
import type { AgentStorageSummary } from "@/lib/files/browser-types";

const TTL = 5 * 60_000;
const cache = new Map<string, AgentStorageSummary>();
const pending = new Map<string, Promise<AgentStorageSummary>>();

/** Process-local cache, tenant keyed; a cold instance measures again. Passive
 * HTTP never wakes a sleeping computer or refreshes its idle clock. */
export async function loadAgentStorage(
  tenantId: string,
): Promise<AgentStorageSummary> {
  const previous = cache.get(tenantId);
  if (previous && Date.now() - Date.parse(previous.checkedAt) < TTL)
    return previous;
  const existing = pending.get(tenantId);
  if (existing) return existing;
  const promise = (async () => {
    const { response } = await tenantRuntimeFetch(
      tenantId,
      "/admin/ops/volume-report",
      { signal: AbortSignal.timeout(45_000) },
    );
    if (isRuntimeAsleepResponse(response)) {
      if (previous) return { ...previous, stale: true, asleep: true };
      throw new RuntimeAsleepError();
    }
    if (!response.ok) throw new Error("Storage totals are unavailable.");
    const summary = storageSummary(await response.json());
    if (cache.size >= 100) cache.delete(cache.keys().next().value!);
    cache.set(tenantId, summary);
    return summary;
  })().finally(() => pending.delete(tenantId));
  pending.set(tenantId, promise);
  return promise;
}
