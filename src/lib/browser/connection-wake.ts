/**
 * One signal for "this page's connections may have died without saying so",
 * shared by every long-lived stream (a chat run's SSE, a conversation's
 * Realtime topic) so each can resume instead of sitting on a dead socket.
 *
 * Why streams can't just wait for an error: when a Mac sleeps, its network
 * goes with it, and a socket can come back dead with nothing reported to the
 * page. A reader then waits on it until its own stall timer fires — and timers
 * don't run while the machine sleeps, so that wait starts over at wake. The
 * fix is the one T3 Code's connection supervisor uses: treat waking up as a
 * reason to check (or replace) the connection right away.
 *
 * Reasons:
 *   - `sleep`: the machine slept. Timers stop while it sleeps but the wall
 *     clock doesn't, so a tick that lands far past its due time on a visible
 *     page means the page was frozen.
 *   - `visible`: the tab came back to the foreground. A browser that marks a
 *     sleeping machine's windows hidden reports the sleep this way instead.
 *   - `online`: the browser reports the network back.
 *   - `pageshow`: restored from the back/forward cache, every socket closed.
 */
export type ConnectionWakeReason = "sleep" | "visible" | "online" | "pageshow";

export type ConnectionWake = {
  reason: ConnectionWakeReason;
  /** How long the page was asleep or in the background; 0 when unknown. */
  awayMs: number;
};

/** How often the sleep detector ticks while the page is open. */
export const WAKE_TICK_MS = 5_000;

/**
 * How late a tick has to be to count as sleep. Generous on purpose: a long
 * main-thread stall reads the same way, and a false wake only costs a
 * reconnect at the cursor.
 */
export const WAKE_SLEEP_GAP_MS = 15_000;

/**
 * The detector itself, free of the DOM so it can be driven by a test clock.
 * The browser binding below feeds it timer ticks and page events.
 */
export function createWakeDetector(input: {
  now: () => number;
  emit: (wake: ConnectionWake) => void;
}) {
  let lastTick = input.now();
  let hiddenAt: number | null = null;
  return {
    tick(visible: boolean) {
      const now = input.now();
      const gap = now - lastTick;
      lastTick = now;
      // A hidden tab's timers are throttled (to once a minute after a while),
      // so its late ticks are the browser's doing — and coming back to the
      // tab reports `visible` anyway.
      if (!visible || hiddenAt !== null) return;
      if (gap > WAKE_TICK_MS + WAKE_SLEEP_GAP_MS) {
        input.emit({ reason: "sleep", awayMs: gap - WAKE_TICK_MS });
      }
    },
    visibility(visible: boolean) {
      const now = input.now();
      if (!visible) {
        hiddenAt ??= now;
        return;
      }
      const awayMs = hiddenAt === null ? 0 : now - hiddenAt;
      hiddenAt = null;
      // The throttled ticks of the hidden stretch are not sleep.
      lastTick = now;
      input.emit({ reason: "visible", awayMs });
    },
    online() {
      input.emit({ reason: "online", awayMs: 0 });
    },
    pageshow(persisted: boolean) {
      if (persisted) input.emit({ reason: "pageshow", awayMs: 0 });
    },
  };
}

type WakeListener = (wake: ConnectionWake) => void;

const listeners = new Set<WakeListener>();
let uninstall: (() => void) | null = null;

function install(): () => void {
  const visible = () => document.visibilityState === "visible";
  const detector = createWakeDetector({
    now: Date.now,
    emit: (wake) => {
      for (const listener of [...listeners]) {
        try {
          listener(wake);
        } catch {
          // One subscriber's failure must not keep the others from resuming.
        }
      }
    },
  });
  if (!visible()) detector.visibility(false);
  const timer = window.setInterval(() => detector.tick(visible()), WAKE_TICK_MS);
  const onVisibility = () => detector.visibility(visible());
  const onOnline = () => detector.online();
  const onPageShow = (event: PageTransitionEvent) => detector.pageshow(event.persisted);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("online", onOnline);
  window.addEventListener("pageshow", onPageShow);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("online", onOnline);
    window.removeEventListener("pageshow", onPageShow);
  };
}

/**
 * Subscribe to wakes. The detector runs only while someone listens, and a
 * no-op outside the browser. Returns the unsubscribe.
 */
export function onConnectionWake(listener: WakeListener): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  listeners.add(listener);
  uninstall ??= install();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && uninstall) {
      uninstall();
      uninstall = null;
    }
  };
}

/**
 * Wait `ms` (or, with `Infinity`, until the next wake), cut short by a wake
 * or by `signal` aborting — a retry loop's backoff that the network coming
 * back ends early instead of after the full delay.
 */
export function sleepUntilWake(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopWake = () => {};
    const done = () => {
      if (timer !== undefined) clearTimeout(timer);
      stopWake();
      signal?.removeEventListener("abort", done);
      resolve();
    };
    // setTimeout(Infinity) would fire at once: an unbounded wait has no timer.
    if (Number.isFinite(ms)) timer = setTimeout(done, ms);
    stopWake = onConnectionWake(done);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/** Whether the browser believes it's online; true outside the browser. */
export function browserOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}
