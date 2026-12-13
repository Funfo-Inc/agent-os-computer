/**
 * Serialize AND coalesce a rebuild that reads the latest saved state.
 *
 * Every caller has already written what it needs the rebuild to see before it
 * asks for one. A run that hasn't started yet will read that write, so a
 * caller arriving while a run is queued simply joins it. A caller arriving
 * while a run is IN FLIGHT can't join that one — it may have read before the
 * write — so it queues (or joins) the single run that starts after it. Runs
 * for the same key never overlap.
 *
 * Why it matters (2026-10-27): `reloadAgents` rebuilds every agent
 * on the agent computer — 126 there, each with its tools, workspace, chat
 * channels and Lark socket — and the queue it used to have ran one full
 * rebuild per save. The 管理者 changing ~20 agents' models in one step meant
 * ~20 back-to-back rebuilds, ~60 in nine minutes, and the JavaScript heap ran
 * out mid-run. Coalesced, a burst costs at most two rebuilds: the one already
 * running and one after it.
 */
export function coalesceReloads<K extends object, T>(
  run: (key: K) => Promise<T>,
  options: { onStart?: (callers: number) => void } = {},
): (key: K) => Promise<T> {
  type Lane = { tail: Promise<unknown>; queued: Promise<T> | null; callers: number };
  const lanes = new WeakMap<K, Lane>();
  return (key) => {
    let lane = lanes.get(key);
    if (!lane) {
      lane = { tail: Promise.resolve(), queued: null, callers: 0 };
      lanes.set(key, lane);
    }
    lane.callers += 1;
    if (lane.queued) return lane.queued;
    const current = lane;
    const next: Promise<T> = current.tail.then(noop, noop).then(() => {
      // From here this run may read at any moment, so a later caller's write
      // could miss it — they must queue the next run instead of joining.
      if (current.queued === next) current.queued = null;
      const callers = current.callers;
      current.callers = 0;
      options.onStart?.(callers);
      return run(key);
    });
    current.queued = next;
    current.tail = next;
    return next;
  };
}

function noop(): void {}
