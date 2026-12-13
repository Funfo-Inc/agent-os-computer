/**
 * Screen point -> page coordinate for the browser takeover's live view.
 *
 * Its own module rather than a helper inside the dialog because it is the one
 * piece of that component that is pure arithmetic, and getting it wrong is
 * invisible until someone's click lands somewhere else.
 */

/** The bit of an `<img>` the mapping needs — so a test can stand one up. */
export type FrameBox = {
  getBoundingClientRect(): { left: number; top: number; width: number; height: number };
  naturalWidth: number;
  naturalHeight: number;
};

/**
 * Where a click on the view lands in the remote page.
 *
 * Measured off the IMAGE, never the surface around it. The surface takes
 * whatever height the dialog has left, so it does not match the frame's aspect
 * ratio, and `object-contain` letterboxes inside the image's own box — which is
 * not the surface's box unless the CSS forces it to be. Measuring the wrong one
 * scales every click: exact at the centre, worse toward the edges, which reads
 * as the page reacting a couple of dozen pixels away from the cursor. So mirror
 * what `object-contain` actually does, in the box it actually does it in: one
 * scale for both axes, centred.
 *
 * Returns null when there is nothing to map through yet (no frame has painted),
 * which is the caller's cue to drop the event rather than send a guess.
 */
export function toPage(
  img: FrameBox | null,
  clientX: number,
  clientY: number,
  viewport: { width: number; height: number },
): { x: number; y: number } | null {
  if (!img) return null;
  const rect = img.getBoundingClientRect();
  // The frame's own pixels, not what the runtime said its viewport was: the
  // image is what `object-contain` letterboxes, so the image is what decides
  // where each page pixel was painted.
  const frameWidth = img.naturalWidth || viewport.width;
  const frameHeight = img.naturalHeight || viewport.height;
  if (rect.width <= 0 || rect.height <= 0 || frameWidth <= 0 || frameHeight <= 0) return null;
  const scale = Math.min(rect.width / frameWidth, rect.height / frameHeight);
  if (!(scale > 0)) return null;
  const offsetX = (rect.width - frameWidth * scale) / 2;
  const offsetY = (rect.height - frameHeight * scale) / 2;
  const frameX = (clientX - rect.left - offsetX) / scale;
  const frameY = (clientY - rect.top - offsetY) / scale;
  // Frame pixel -> page pixel. 1:1 today (the runtime caps the capture at the
  // viewport), but reading it off the frame keeps a scaled capture from
  // silently turning into a mis-click.
  return {
    // A click on a letterbox bar clamps to the edge rather than reporting a
    // coordinate outside the page that the runtime would clamp anyway.
    x: clampTo((frameX * viewport.width) / frameWidth, viewport.width),
    y: clampTo((frameY * viewport.height) / frameHeight, viewport.height),
  };
}

function clampTo(value: number, max: number): number {
  return Math.round(Math.min(max, Math.max(0, value)));
}
