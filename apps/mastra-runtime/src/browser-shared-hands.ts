// One browser, two pairs of hands.
//
// On a person's own computer the Browser tab of a chat shows the agent's
// browser live, and the person clicks, scrolls and types in it whenever they
// like while the agent goes on working (browser-takeover.ts, a watch with
// hands). There is no "take control" and no "hand back": nobody is locked out.
//
// Two things still have to hold, and they are what this module keeps:
//
//   - A step is not torn in two. Playwright has ONE pointer per page. An
//     agent's click is "move there, press, release", and a pointer move of the
//     person's landing in the middle would send the press to wherever THEY
//     were pointing. So while an agent's step that uses the pointer or the
//     keyboard runs, the person's input is dropped, not queued: a queued click
//     would land a moment later on a page that is no longer the one it was
//     aimed at. Such steps take a fraction of a second. Reading the page,
//     opening an address and waiting hold nothing, so the person is never
//     shut out for long. The other way round, an agent's step waits a moment
//     for a button the person is holding down.
//
//   - The agent is told. It acts on what it last read, so when the person
//     clicked, typed or went somewhere since then, its next browser step says
//     so and it reads the page again (`takeTouch`).
//
// Pure, with the clock passed in, so the test needs no browser.

/** One thing a person did in the live view (browser-takeover.ts, `TakeoverInput`). */
export type PersonInput =
  | { type: "mouse"; action: "move" | "down" | "up" | "wheel" }
  | { type: "key" }
  | { type: "text" }
  | { type: "nav" }
  | { type: "goto" };

/** What a person did in one conversation's tab since the agent last used its browser there. */
export type PersonTouch = {
  /** When they last did it, by the wall clock. */
  at: number;
  /** They went to another page (the address bar, Back, Forward, Reload), not only clicked or typed. */
  navigated: boolean;
};

/**
 * What to do with one input of the person's:
 * `apply` it; `release` the button they hold without moving the pointer (an
 * agent's step is running, and theirs must not be left pressed); or `drop` it.
 */
export type PersonVerdict = "apply" | "release" | "drop";

export type SharedHands = {
  /** Run one step of the agent's that uses the pointer or the keyboard. */
  agentActs<T>(run: () => Promise<T>): Promise<T>;
  /** Decide one input of the person's, in the tab of conversation `thread`, and remember what it changes. */
  person(input: PersonInput, thread: string): PersonVerdict;
  /** The person's view closed: whatever they held is let go. */
  letGo(): void;
  /** What the person did in `thread`'s tab since this was last asked, or null. Asking forgets it. */
  takeTouch(thread: string): PersonTouch | null;
};

export const SHARED_HANDS_LIMITS = {
  /** How long an agent's step waits for a button the person is holding. */
  waitForReleaseMs: 1_500,
  /**
   * A press with no release after this long is forgotten: the release was
   * lost (the view closed mid-drag, the page went away), and every later step
   * of the agent's must not wait for it.
   */
  pressLastsMs: 10_000,
} as const;

export function createSharedHands(
  options: { now?: () => number; waitForReleaseMs?: number; pressLastsMs?: number } = {},
): SharedHands {
  const now = options.now ?? Date.now;
  const waitForReleaseMs = options.waitForReleaseMs ?? SHARED_HANDS_LIMITS.waitForReleaseMs;
  const pressLastsMs = options.pressLastsMs ?? SHARED_HANDS_LIMITS.pressLastsMs;
  /** Steps of the agent's running now. */
  let acting = 0;
  /** When the person pressed a button that is still down, or null. */
  let pressedAt: number | null = null;
  let released: Array<() => void> = [];
  const touches = new Map<string, PersonTouch>();

  const pressed = () => pressedAt !== null && now() - pressedAt < pressLastsMs;
  const release = () => {
    pressedAt = null;
    const waiting = released;
    released = [];
    for (const done of waiting) done();
  };

  return {
    agentActs: async (run) => {
      // Counted before the wait: from here on the person's moves are dropped,
      // so their drag stops where it is instead of going on under the step.
      acting += 1;
      try {
        if (pressed() && waitForReleaseMs > 0) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, waitForReleaseMs);
            timer.unref?.();
            released.push(() => {
              clearTimeout(timer);
              resolve();
            });
          });
        }
        return await run();
      } finally {
        acting -= 1;
      }
    },
    person: (input, thread) => {
      if (input.type === "mouse" && input.action === "up" && pressed()) {
        const busy = acting > 0;
        release();
        return busy ? "release" : "apply";
      }
      if (acting > 0) return "drop";
      if (input.type === "mouse") {
        if (input.action === "down") pressedAt = now();
        // Pointing at something and scrolling change nothing the agent acts on.
        if (input.action !== "down") return "apply";
      }
      const before = touches.get(thread);
      touches.set(thread, {
        at: now(),
        navigated: Boolean(before?.navigated) || input.type === "nav" || input.type === "goto",
      });
      return "apply";
    },
    letGo: release,
    takeTouch: (thread) => {
      const touch = touches.get(thread) ?? null;
      touches.delete(thread);
      return touch;
    },
  };
}

/**
 * The agent's browser tools that neither move the pointer nor type: they read
 * the page, go somewhere, wait, or do something beside the page. The person's
 * input goes on landing while one of these runs. Every other tool, one added
 * later included, counts as a step that must not be torn in two.
 */
const HANDS_OFF_TOOL_IDS: ReadonlySet<string> = new Set([
  "browser_goto",
  "browser_snapshot",
  "browser_back",
  "browser_wait",
  "browser_tabs",
  "browser_screenshot",
  "browser_record",
  "browser_evaluate",
  "browser_download",
  "browser_dialog",
  "browser_close",
  "browser_request_signin",
  "browser_request_takeover",
]);

export function usesPointerOrKeys(toolId: string): boolean {
  return !HANDS_OFF_TOOL_IDS.has(toolId);
}

/**
 * Tools whose result is not the place to say the person touched the page: the
 * two that only put a card in the chat (the chat reads their result), and the
 * one that closes the browser. What the person did is kept for the next step
 * that looks at the page.
 */
const SAYS_NOTHING_TOOL_IDS: ReadonlySet<string> = new Set([
  "browser_request_signin",
  "browser_request_takeover",
  "browser_close",
]);

export function reportsPersonTouch(toolId: string): boolean {
  return !SAYS_NOTHING_TOOL_IDS.has(toolId);
}

/** What the agent is told when the person used its browser since its last step. */
export function personTouchNote(touch: PersonTouch, toolId: string): string {
  const did = touch.navigated
    ? "The user went to another page in this browser (or clicked or typed in it) since your last step"
    : "The user clicked or typed in this browser since your last step";
  const next =
    toolId === "browser_snapshot"
      ? "This snapshot shows the page as it is now; refs from an earlier snapshot no longer hold."
      : "The page may not be where you left it: take a fresh browser_snapshot before using refs from an earlier one.";
  return `${did}. They see it live in the Browser tab beside the chat and share it with you. ${next}`;
}

/** A tool's result with that note on it. Anything that is not a plain object is returned as it was. */
export function withPersonTouchNote(result: unknown, touch: PersonTouch | null, toolId: string): unknown {
  if (!touch || !result || typeof result !== "object" || Array.isArray(result)) return result;
  return { ...(result as Record<string, unknown>), userActivity: personTouchNote(touch, toolId) };
}
