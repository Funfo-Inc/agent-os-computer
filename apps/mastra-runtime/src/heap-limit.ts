// How big the server's JavaScript heap may get, sized to the box.
//
// Node picks its own heap limit and stops scaling early: half the box's
// memory up to 2 GB, and 4 GB from 15 GB of RAM up, however big the box is.
// A 16 GB agent computer therefore ran out of JavaScript memory with 60% of
// its RAM free (2026-11-17: heap over 80% of 4 GB held runs to one
// at a time for three hours, then the server was killed at the limit).
//
// So the entrypoint passes `--max-old-space-size` = half the box, the rule
// Node itself follows on small boxes, carried on past its cap:
//
//    4 GB box  →  Node's own 2 GB   (nothing passed)
//    8 GB box  →  4 GB              (was 2 GB)
//   16 GB box  →  8 GB              (was 4 GB)
//
// The limit is a ceiling, not a reservation: the heap only grows when the
// server needs it, and the admission gate (runtime-limits.ts) still holds
// new runs back at 80% of whatever limit is in force and at 80% of the
// box's RAM.
//
// Tunables: MASTRA_RUNTIME_HEAP_SHARE (default 0.5; 0 keeps Node's default).
// An explicit --max-old-space-size in NODE_OPTIONS wins.

const MIB = 1024 ** 2;
const DEFAULT_HEAP_SHARE = 0.5;
/** Past this the heap alone could starve the commands and browsers sharing the box. */
const MAX_HEAP_SHARE = 0.75;

export function heapLimitMiB(input: {
  /** The box's memory limit in bytes (cgroup-aware, box-memory.ts). */
  memBytes: number;
  /** The heap limit Node picked by itself, in bytes (v8 `heap_size_limit`). */
  defaultLimitBytes: number;
  env: Record<string, string | undefined>;
}): number | null {
  const { memBytes, defaultLimitBytes, env } = input;
  if (/--max[-_]old[-_]space[-_]size/.test(env.NODE_OPTIONS ?? "")) return null;
  const raw = env.MASTRA_RUNTIME_HEAP_SHARE;
  const parsed = raw === undefined || raw.trim() === "" ? DEFAULT_HEAP_SHARE : Number(raw);
  const share = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 0), MAX_HEAP_SHARE) : DEFAULT_HEAP_SHARE;
  if (share === 0) return null;
  if (!Number.isFinite(memBytes) || memBytes <= 0) return null;
  const target = Math.floor((memBytes * share) / MIB);
  // Only ever raise it: where Node already allows this much, leave Node alone.
  if (!Number.isFinite(defaultLimitBytes) || target * MIB <= defaultLimitBytes) return null;
  return target;
}
