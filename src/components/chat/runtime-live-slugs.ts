import type { RuntimeAgentsResponse } from "@/components/shell/types";

/** How long the last good read of loaded agents stands in for reads that failed. */
export const LIVE_SLUGS_GRACE_MS = 2 * 60_000;

/**
 * Keep the last known set of loaded agents across a runtime read that failed
 * while the agent computer is awake.
 *
 * `/api/agents` asks the agent computer which agents are loaded and gives up
 * after 10 s. A read that times out (the computer is busy rebuilding every
 * agent after a burst of saves) or drops says nothing about what's loaded,
 * but it comes back as `ok: false` with an empty `slugs` — and every agent
 * then shows the amber "Unavailable" badge until the next good read
 * (2026-10-27, on one agent computer, during a bulk model change). Agents never unload
 * during a rebuild, so the previous answer is the better one.
 *
 * Bounded by `LIVE_SLUGS_GRACE_MS` from the last GOOD read, so an agent
 * computer that really stops answering still shows it. An asleep computer
 * answers definitively and is never overridden. Pure; `now` is passed in.
 */
export function carryLiveSlugs(
  next: RuntimeAgentsResponse,
  previous: RuntimeAgentsResponse | undefined,
  now: number,
): RuntimeAgentsResponse {
  if (next.runtime.ok) return { ...next, runtime: { ...next.runtime, liveAt: now } };
  if (next.runtime.asleep) return next;
  const liveAt = previous?.runtime.liveAt;
  if (!previous || liveAt === undefined || now - liveAt > LIVE_SLUGS_GRACE_MS) return next;
  return {
    ...next,
    runtime: { ...next.runtime, slugs: previous.runtime.slugs, liveAt, slugsCarried: true },
  };
}
