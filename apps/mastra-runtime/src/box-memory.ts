// How much memory this box really has. No side effects on import: the
// entrypoint's heap sizing (heap-limit-cli.ts) reads it before the server
// starts, and runtime-limits.ts sizes every cap from it.

import { readFileSync } from "node:fs";
import { totalmem } from "node:os";

export function readFirstLine(path: string): string | null {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return null;
  }
}

/**
 * Effective memory limit in bytes: the MIN of host RAM and any cgroup limit.
 * In a container `/proc/meminfo`/`os.totalmem()` can report the host's memory,
 * so we also read the cgroup (v2 then v1) and take the tightest real bound.
 */
export function effectiveMemoryBytes(): number {
  const host = totalmem();
  let limit = host;
  const v2 = readFirstLine("/sys/fs/cgroup/memory.max");
  if (v2 && v2 !== "max") {
    const n = Number(v2);
    if (Number.isFinite(n) && n > 0) limit = Math.min(limit, n);
  }
  const v1 = readFirstLine("/sys/fs/cgroup/memory/memory.limit_in_bytes");
  if (v1) {
    const n = Number(v1);
    // v1 "unlimited" is a huge sentinel (~9.2e18); ignore anything >> host.
    if (Number.isFinite(n) && n > 0 && n < host * 4) limit = Math.min(limit, n);
  }
  return limit;
}
