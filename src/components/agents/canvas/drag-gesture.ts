/**
 * The click-vs-drag decision for a canvas card.
 *
 * Cards on the org chart do double duty: the body opens the agent's DM, and
 * the same surface drags the card to rearrange the lane. Telling those apart
 * is a threshold — but it has to gate BOTH outcomes, and it originally gated
 * only one. Movement was applied on every pointer move while the "this was a
 * drag" flag waited for the threshold, so the tremor in an ordinary click
 * nudged the card a pixel or two and the debounced layout save made that
 * nudge permanent. Clicking a card to chat with an agent looked like dragging
 * it across the canvas.
 *
 * Pure and separate from the canvas because it is the one part of the gesture
 * with a rule worth testing on its own.
 */

/** How far the pointer may wander before a press stops being a click. */
export const DRAG_SLOP_PX = 4;

/** Where the gesture started: pointer position, and the card's offset then. */
export type DragOrigin = { px: number; py: number; ox: number; oy: number };

export type DragStep = {
  /** True once the gesture is a rearrange — the card body must not navigate. */
  committed: boolean;
  /** Where to put the card, or null while the press is still a click. */
  offset: { x: number; y: number } | null;
};

/**
 * Resolve one pointer move.
 *
 * `committed` is sticky: a drag that wanders back inside the slop is still a
 * drag, so releasing it there rearranges rather than opening a DM the user
 * never asked for.
 *
 * Crossing the threshold applies the FULL delta rather than the distance past
 * it. The card catches up to the cursor in one 4px step — imperceptible, and
 * it keeps the card under the pointer for the rest of the gesture instead of
 * trailing it forever.
 */
export function dragStep(
  origin: DragOrigin,
  point: { x: number; y: number },
  /** Canvas zoom; screen pixels are divided by it to get canvas units. */
  scale: number,
  committed: boolean,
): DragStep {
  const dx = point.x - origin.px;
  const dy = point.y - origin.py;
  if (!committed && Math.hypot(dx, dy) <= DRAG_SLOP_PX) {
    return { committed: false, offset: null };
  }
  // A zero/NaN scale would put the card at Infinity, off in unreachable
  // canvas space with no way back but the fit button.
  const k = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return { committed: true, offset: { x: origin.ox + dx / k, y: origin.oy + dy / k } };
}
