// Long user messages (e.g. a big pasted block) clamp to this pixel height with
// a fade + "Show more" toggle. Sized to show ~11 lines at the bubble's 0.875rem
// font before truncating, so short and medium messages never collapse — only
// genuinely long pastes do.
export const COLLAPSED_MESSAGE_MAX_HEIGHT = 220;

// A message only collapses when it overflows the clamp by more than this, so a
// toggle never appears to hide a single stray line.
const COLLAPSE_SLACK = 24;

/**
 * Decide whether a user message bubble should offer the collapse toggle, given
 * its content's natural height and the current decision.
 *
 * The decision has hysteresis: it turns on above `MAX + SLACK` but only turns
 * off at or below `MAX`. Collapsing changes the bubble's layout (clamped
 * height, `overflow: hidden`, the toggle button), which can reflow the content
 * by a few pixels; with a single threshold a message sitting right on it would
 * flip on → reflow → off → reflow → on inside the ResizeObserver loop until
 * React aborts with "Maximum update depth exceeded" (FUNFO-CONTROL-PLANE-6).
 */
export function nextOverflowing(previous: boolean, scrollHeight: number): boolean {
  if (scrollHeight > COLLAPSED_MESSAGE_MAX_HEIGHT + COLLAPSE_SLACK) return true;
  if (scrollHeight <= COLLAPSED_MESSAGE_MAX_HEIGHT) return false;
  return previous;
}

/**
 * Track the collapse decision outside React state and report only real flips.
 *
 * The bubble measures in a layout effect, and a setState there is a sync
 * update even when the value is unchanged: React's same-value bailout is
 * skipped whenever the fiber still carries lanes, which a context change
 * leaves behind on it. A bubble re-measuring with an unchanged result
 * therefore still queued a sync re-render, and when the thread kept updating
 * (a stream or a reconnect burst) those re-renders chained past React's 50
 * nested-update limit and replaced the app with the error page
 * (FUNFO-CONTROL-PLANE-6, still firing after the hysteresis above). Calling
 * `onChange` only when the decision flips leaves React nothing to schedule.
 */
export function createOverflowTracker(onChange: (overflowing: boolean) => void) {
  let overflowing = false;
  return (scrollHeight: number) => {
    const next = nextOverflowing(overflowing, scrollHeight);
    if (next === overflowing) return;
    overflowing = next;
    onChange(next);
  };
}
