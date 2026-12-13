// --- A browser nobody is using stops drawing ----------------------------------
//
// An agent's Chromium stays open between turns (that is the persistent
// session), and so does the page it was last on. Most pages are still and
// cost nothing, but a page that keeps moving (an animation, a carousel, a live
// chart) is redrawn sixty times a second whether anyone needs it or not. These
// agent computers have no graphics card, so the drawing is done on the CPU:
// on a busy agent computer (2026-12-09) two browsers nobody had used for
// hours held 1.5 of the computer's 4 cores between them, while it was at its
// CPU limit.
//
// So when an agent's browser has gone unused for a while and nobody is
// watching it, a blank tab is put in front of its tabs, and the pages behind
// it stop drawing. Nothing closes: the tabs, what was typed into them and the
// sign-ins all stay, and the pages' own scripts keep running. The next tool
// call, a person opening the Browser tab or taking the controls, or a
// recording brings the agent's tab back in front and closes the blank one.
//
// Measured on a cloud agent computer (2026-12-09), through this module and the
// agent browser's own tools, launcher and profile handling, with a throwaway
// agent: one redrawing page went from 16% of a core to 1.3% behind the blank
// tab and back to 16% after the next step; two conversations' redrawing pages
// went from 34% (60 frames a second each) to 1.5% (1 each) and back. The pages
// kept their state. Note what did NOT stop them: a page behind another
// conversation's tab, in the same window, kept drawing at 60 frames a second.
// Why the blank tab stops what another tab in front does not is not settled;
// what was measured is that it does, and that taking it down brings back what
// was drawing before. `Page.setWebLifecycleState` "frozen" was tried too and
// does nothing to a page in front.

/** The slice of a Playwright Page parking needs. */
export type ParkPage = {
  bringToFront(): Promise<void>;
  close(options?: { runBeforeUnload?: boolean }): Promise<void>;
  isClosed(): boolean;
};

function parkAfterMs(raw: string | undefined): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed)) return 5 * 60_000;
  if (parsed <= 0) return 0;
  return Math.max(parsed, 10_000);
}

export const BROWSER_PARK_LIMITS = {
  /**
   * How long a browser goes without a tool call, a takeover or a person's
   * hands before its tabs go behind a blank one. `MASTRA_BROWSER_PARK_AFTER_MS`
   * overrides it; `0` turns parking off.
   */
  afterMs: parkAfterMs(process.env.MASTRA_BROWSER_PARK_AFTER_MS),
  /** How often the browsers are looked over. */
  sweepMs: 60_000,
  /**
   * A watch asks for its tab every 0.7 s (TAKEOVER_LIMITS.watchLookMs) for as
   * long as the view is open, so a browser asked for within this window is
   * on someone's screen.
   */
  watchGraceMs: 10_000,
} as const;

/**
 * `work`, or a timeout after `ms`. A page whose main thread is stuck answers
 * nothing (browser.ts, BROWSER_TOOL_CALL_TIMEOUT_MS), and parking steps run
 * one at a time: one that never returned would hold every later tool call on
 * that browser behind it.
 */
async function within<T>(work: Promise<T>, ms: number): Promise<{ ok: true; value: T } | { ok: false }> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<{ ok: false }>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false }), ms);
    timer.unref?.();
  });
  try {
    return await Promise.race([work.then((value) => ({ ok: true as const, value })), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** What decides whether one agent's browser may go behind a blank tab now. */
export type ParkCandidate = {
  /** Its Chromium is running. */
  running: boolean;
  /** Tool calls, a takeover or a person opening it, in progress. */
  inFlight: number;
  /** A `browser_record` clip is being filmed: hiding the tab would film nothing. */
  recording: boolean;
  /** A person holds the controls. */
  takeover: boolean;
  /** The last tool call, takeover or person's input. */
  lastUsedAt: number;
  /** The last time a view (the Browser tab, a takeover) asked for its page; 0 for never. */
  lastWatchedAt: number;
  /** Some conversation has a tab open: a browser with none has nothing drawing. */
  hasTabs: boolean;
  /** Already behind a blank tab. */
  parked: boolean;
};

export function shouldParkBrowser(
  candidate: ParkCandidate,
  now: number,
  limits: { afterMs: number; watchGraceMs: number } = BROWSER_PARK_LIMITS,
): boolean {
  if (limits.afterMs <= 0) return false;
  if (!candidate.running || candidate.parked || !candidate.hasTabs) return false;
  if (candidate.inFlight > 0 || candidate.recording || candidate.takeover) return false;
  if (now - candidate.lastUsedAt < limits.afterMs) return false;
  if (now - candidate.lastWatchedAt < limits.watchGraceMs) return false;
  return true;
}

/**
 * The blank tab in front of ONE agent's browser. Putting it there and taking
 * it away run one at a time, in order, so a tool call that arrives while the
 * tab is being put up waits for it and then takes it down: it never acts on a
 * page left hidden.
 */
export class BrowserParking {
  private parked: ParkPage | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  /** Steps queued or running: a park on its way up counts. */
  private pending = 0;

  constructor(
    private readonly deps: {
      /** A new tab in the agent's running browser, or null when it is not running. */
      newPage(): Promise<ParkPage | null>;
      /** Keep `page` out of the conversations' tabs (browser-thread-tabs.ts). */
      reserve(page: ParkPage): void;
      /**
       * The tab to bring back in front: the active tab of `threadId` when that
       * conversation has one, else of the conversation that browsed last.
       */
      front(threadId?: string | null): ParkPage | null;
      log?: (message: string) => void;
      /** Longest one browser call in a step may take; 10 s. */
      stepMs?: number;
    },
  ) {}

  private get stepMs(): number {
    return this.deps.stepMs ?? 10_000;
  }

  /** Whether a blank tab is in front of this browser now. A closed browser took it with it. */
  isParked(): boolean {
    return this.parked !== null && !this.parked.isClosed();
  }

  /**
   * Put a blank tab in front, if `eligible` still says so once it is this
   * call's turn and again once the tab exists. Resolves true when it did.
   */
  park(eligible: () => boolean): Promise<boolean> {
    return this.enqueue(async () => {
      if (this.isParked() || !eligible()) return false;
      const opening = this.deps.newPage().catch(() => null);
      const opened = await within(opening, this.stepMs);
      if (!opened.ok) {
        // A tab that turns up after all is closed when it does.
        void opening.then((late) => late?.close({ runBeforeUnload: false }).catch(() => undefined));
        return false;
      }
      const page = opened.value;
      if (!page) return false;
      this.deps.reserve(page);
      try {
        // Something may have started using the browser while the tab opened.
        if (!eligible()) throw new Error("in use again");
        const fronted = await within(page.bringToFront(), this.stepMs);
        if (!fronted.ok) throw new Error("bringToFront timed out");
      } catch {
        await within(page.close({ runBeforeUnload: false }).catch(() => undefined), this.stepMs);
        return false;
      }
      this.parked = page;
      return true;
    });
  }

  /**
   * Bring the agent's tab back in front and close the blank one. Does nothing
   * when the browser is not parked; never throws.
   */
  unpark(threadId: string | null | undefined, reason: string): Promise<void> {
    // The common case, a browser in use: nothing up and nothing on its way up.
    if (!this.parked && this.pending === 0) return Promise.resolve();
    return this.enqueue(async () => {
      const blank = this.parked;
      this.parked = null;
      if (!blank || blank.isClosed()) return;
      const front = this.deps.front(threadId);
      // In front first, then close: closing the blank tab alone would bring
      // up whichever tab Chromium picks, not necessarily this conversation's.
      if (front && !front.isClosed()) await within(front.bringToFront().catch(() => undefined), this.stepMs);
      await within(blank.close({ runBeforeUnload: false }).catch(() => undefined), this.stepMs);
      this.deps.log?.(`back in front (${reason})`);
    });
  }

  private enqueue<T>(step: () => Promise<T>): Promise<T> {
    this.pending += 1;
    const run = this.chain.then(step, step).finally(() => {
      this.pending -= 1;
    });
    this.chain = run.catch(() => undefined);
    return run;
  }
}
