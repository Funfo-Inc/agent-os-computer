import {
  PRESENCE_HEARTBEAT_INTERVAL_MS,
  PRESENCE_REQUEST_TIMEOUT_MS,
  presenceBackoffMs,
} from "./timing";

/**
 * What one heartbeat POST came back with, already classified:
 *
 *   - `ok`: the server recorded it (204).
 *   - `disabled`: the feature is off for this agent computer — stop for good.
 *   - `forbidden`: 400/401/403/404 — not an eligible member here (signed out,
 *     embed/anonymous account, removed from the agent computer). Stop until the
 *     scope changes; retrying can't fix it.
 *   - `retry`: 429, 5xx, a network error or a timeout — back off and try again.
 */
export type HeartbeatOutcome =
  | { kind: "ok" }
  | { kind: "disabled" }
  | { kind: "forbidden" }
  | { kind: "retry"; retryAfterMs?: number };

export type PresencePublisherDeps = {
  send: (signal: AbortSignal) => Promise<HeartbeatOutcome>;
  isVisible: () => boolean;
  /** Called after each accepted heartbeat (the chart re-reads on the first). */
  onAccepted?: () => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  timeoutMs?: number;
};

export type PresencePublisher = {
  /** Page became visible, came back online, or resumed: beat now. */
  wake: () => void;
  /** Page hidden or frozen: stop scheduling (an in-flight beat may land). */
  pause: () => void;
  /** Scope ended (unmount, workspace/user switch): cancel everything. */
  dispose: () => void;
};

/**
 * The shell's heartbeat loop for ONE (agent computer, signed-in user) scope,
 * kept free of React and the DOM so its lifecycle can be tested on a fake clock.
 *
 * Rules (docs/plans/member-online-presence.md):
 *   - Beat immediately on start, then every 30 s while the page is visible.
 *   - A hidden page publishes nothing; returning beats right away.
 *   - Never two beats in flight from one tab; triggers that arrive meanwhile
 *     coalesce into the one already running.
 *   - Each request gives up after 10 s.
 *   - Transient failures back off (5 s … 60 s cap); terminal answers stop.
 *   - There is no "set offline" write. Stopping just lets the row expire, so a
 *     second tab or device keeps the member online on its own beats.
 */
export function createPresencePublisher(deps: PresencePublisherDeps): PresencePublisher {
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer =
    deps.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const timeoutMs = deps.timeoutMs ?? PRESENCE_REQUEST_TIMEOUT_MS;

  let stopped = false;
  let timer: unknown = null;
  let inFlight: AbortController | null = null;
  let failures = 0;

  const cancelTimer = () => {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  };

  const schedule = (ms: number) => {
    cancelTimer();
    if (stopped || !deps.isVisible()) return;
    timer = setTimer(() => {
      timer = null;
      void beat();
    }, ms);
  };

  const beat = async () => {
    if (stopped || inFlight || !deps.isVisible()) return;
    cancelTimer();
    const controller = new AbortController();
    inFlight = controller;
    const timeout = setTimer(() => controller.abort(), timeoutMs);
    let outcome: HeartbeatOutcome;
    try {
      outcome = await deps.send(controller.signal);
    } catch {
      outcome = { kind: "retry" };
    } finally {
      clearTimer(timeout);
      if (inFlight === controller) inFlight = null;
    }
    // A late answer from a disposed scope must not schedule anything.
    if (stopped) return;
    switch (outcome.kind) {
      case "ok":
        failures = 0;
        deps.onAccepted?.();
        schedule(PRESENCE_HEARTBEAT_INTERVAL_MS);
        return;
      case "disabled":
      case "forbidden":
        stopped = true;
        cancelTimer();
        return;
      case "retry":
        failures += 1;
        schedule(presenceBackoffMs(failures, outcome.retryAfterMs));
        return;
    }
  };

  // Entry is itself a trigger.
  void beat();

  return {
    wake: () => {
      if (stopped) return;
      void beat();
    },
    pause: () => {
      cancelTimer();
    },
    dispose: () => {
      stopped = true;
      cancelTimer();
      inFlight?.abort();
      inFlight = null;
    },
  };
}

/** Classify a heartbeat response into the outcome the loop acts on. */
export async function heartbeatOutcomeFromResponse(
  res: Pick<Response, "status" | "ok" | "headers" | "json">,
  retryAfter: (header: string | null) => number,
): Promise<HeartbeatOutcome> {
  if (res.status === 204) return { kind: "ok" };
  if (res.ok) {
    const body = (await res.json().catch(() => null)) as { enabled?: unknown } | null;
    return body?.enabled === false ? { kind: "disabled" } : { kind: "ok" };
  }
  if ([400, 401, 403, 404].includes(res.status)) return { kind: "forbidden" };
  return { kind: "retry", retryAfterMs: retryAfter(res.headers.get("retry-after")) };
}
