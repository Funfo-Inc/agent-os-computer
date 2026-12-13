/**
 * Bookkeeping for the fingers on a pan/zoom canvas.
 *
 * The canvas tracks touches by pointer id from pointerdown to pointerup, but
 * that pointerup is not guaranteed to reach it: a finger lifted after its
 * target unmounted, or outside the canvas before the pan captured it, leaves
 * its id behind. The next touch then counted as a second finger, and the
 * pinch setup called `setPointerCapture` on the dead id, which throws
 * NotFoundError (FUNFO-CONTROL-PLANE-G) and broke every later touch on the
 * canvas until a reload.
 *
 * Pure and separate from the canvas so the recovery can be tested on its own.
 */

export type TouchPoint = { x: number; y: number };

/**
 * Record a finger going down. The first finger of a gesture is the primary
 * pointer, so no other touch can still be down: anything left in the map is
 * stale and is dropped.
 */
export function addTouchPoint(
  points: Map<number, TouchPoint>,
  e: { pointerId: number; isPrimary: boolean; clientX: number; clientY: number },
): void {
  if (e.isPrimary) points.clear();
  points.set(e.pointerId, { x: e.clientX, y: e.clientY });
}

/**
 * Capture every tracked finger on `el` for a pinch. A finger the browser no
 * longer knows can't be captured; it is dropped instead, so the caller can
 * recount before treating the gesture as a pinch.
 */
export function captureTouchPoints(
  el: Pick<Element, "setPointerCapture">,
  points: Map<number, TouchPoint>,
): void {
  for (const id of [...points.keys()]) {
    try {
      el.setPointerCapture(id);
    } catch {
      points.delete(id);
    }
  }
}
