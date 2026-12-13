import "server-only";

import { localRuntimeTarget } from "@/lib/local-edition";
import { loadTenantRuntime } from "@/lib/runtime/client";
import { countActiveRuntimeWork, probeRuntimeActiveRuns } from "@/lib/runtime/idle";
import type { ActiveWork } from "@/lib/runtime/update-guard";

/**
 * What restarting the Mac app's VM would end right now: an update, or a new
 * size. Null when it cannot be counted (no agent computer yet).
 */
export async function localActiveWork(): Promise<ActiveWork | null> {
  const target = localRuntimeTarget();
  if (!target) return null;
  try {
    const counts = await countActiveRuntimeWork(target.tenantId);
    let onBox: number | null = null;
    try {
      onBox = (await probeRuntimeActiveRuns(await loadTenantRuntime(target.tenantId))).active;
    } catch {
      onBox = null;
    }
    return { ...counts, onBox };
  } catch {
    return null;
  }
}
