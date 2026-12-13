import assert from "node:assert/strict";
import { test } from "node:test";

import { toPage, type FrameBox } from "./takeover-geometry";

const VIEWPORT = { width: 1280, height: 800 };

function frame(
  rect: { left: number; top: number; width: number; height: number },
  natural = VIEWPORT,
): FrameBox {
  return {
    getBoundingClientRect: () => rect,
    naturalWidth: natural.width,
    naturalHeight: natural.height,
  };
}

/**
 * Where the browser paints frame pixel (fx, fy) given `object-contain` — the
 * forward direction, written out independently. `toPage` must invert it, and
 * that round trip is the whole correctness property: anything else means a
 * click landing somewhere the person did not point at.
 */
function paintedAt(
  rect: { left: number; top: number; width: number; height: number },
  natural: { width: number; height: number },
  fx: number,
  fy: number,
): { clientX: number; clientY: number } {
  const scale = Math.min(rect.width / natural.width, rect.height / natural.height);
  return {
    clientX: rect.left + (rect.width - natural.width * scale) / 2 + fx * scale,
    clientY: rect.top + (rect.height - natural.height * scale) / 2 + fy * scale,
  };
}

test("inverts object-contain exactly, whatever shape the box is", () => {
  const boxes = [
    // Letterboxed left/right: the surface is wider than the frame.
    { left: 187, top: 146, width: 1138, height: 604 },
    // Letterboxed top/bottom: taller than the frame.
    { left: 0, top: 0, width: 800, height: 900 },
    // Exactly the frame's aspect ratio: no bars at all.
    { left: 40, top: 12, width: 640, height: 400 },
    // Bigger than the frame, and at a fractional offset.
    { left: 10.5, top: 7.25, width: 1600, height: 1000 },
  ];
  for (const rect of boxes) {
    for (const [fx, fy] of [
      [0, 0],
      [100, 100],
      [400, 250],
      [640, 400],
      [900, 600],
      [1200, 700],
      [1279, 799],
    ]) {
      const { clientX, clientY } = paintedAt(rect, VIEWPORT, fx, fy);
      const at = toPage(frame(rect), clientX, clientY, VIEWPORT);
      assert.ok(at, "expected a mapping");
      assert.equal(at.x, fx, `x at (${fx},${fy}) in ${JSON.stringify(rect)}`);
      assert.equal(at.y, fy, `y at (${fx},${fy}) in ${JSON.stringify(rect)}`);
    }
  }
});

test("the old bug: measuring the SURFACE instead of the image mis-scales the click", () => {
  // The regression. `h-full` cannot resolve inside a `max-h` dialog that has no
  // definite height, so the image keeps its own aspect ratio at full width and
  // overflows the surface — 1138x711 painted inside a 1138x604 surface. The two
  // boxes disagree, and only the image's is where the pixels went.
  const surface = { left: 187, top: 146, width: 1138, height: 604 };
  const image = { left: 187, top: 146, width: 1138, height: 711.25 };

  // Aim at the page pixel the person can see at page x=101.
  const seen = paintedAt(image, VIEWPORT, 101, 300);
  assert.equal(toPage(frame(image), seen.clientX, seen.clientY, VIEWPORT)?.x, 101);

  // Measuring the surface instead lands ~96px away — left of the cursor on the
  // left half, right of it on the right half, and spot on in the middle.
  const wrong = toPage(frame(surface), seen.clientX, seen.clientY, VIEWPORT);
  assert.equal(wrong?.x, 5);

  const middle = paintedAt(image, VIEWPORT, 640, 300);
  assert.equal(toPage(frame(surface), middle.clientX, middle.clientY, VIEWPORT)?.x, 640);
});

test("a capture scaled down from the viewport still maps to page pixels", () => {
  // The runtime caps the screencast at the viewport, so frames arrive 1:1 —
  // but the mapping reads the scale off the frame rather than assuming it.
  const half = { width: 640, height: 400 };
  const rect = { left: 0, top: 0, width: 640, height: 400 };
  const at = toPage(frame(rect, half), 320, 200, VIEWPORT);
  assert.deepEqual(at, { x: 640, y: 400 });
});

test("clicks on the letterbox bars clamp to the page's edge", () => {
  const rect = { left: 100, top: 0, width: 1000, height: 800 };
  // Frame is 1280x800 in a 1000x800 box -> scale 0.78125, no horizontal bars;
  // use a taller box so there ARE bars to click on.
  const tall = { left: 0, top: 0, width: 1280, height: 1000 };
  assert.deepEqual(toPage(frame(tall), 640, 5, VIEWPORT), { x: 640, y: 0 });
  assert.deepEqual(toPage(frame(tall), 640, 995, VIEWPORT), { x: 640, y: 800 });
  // And off the left edge of a horizontally letterboxed box.
  assert.equal(toPage(frame(rect), 100, 400, VIEWPORT)?.x, 0);
});

test("nothing to map through yields null, so the caller drops the event", () => {
  assert.equal(toPage(null, 10, 10, VIEWPORT), null);
  // Before the first frame paints, an <img> has no intrinsic size and no box.
  assert.equal(
    toPage(frame({ left: 0, top: 0, width: 0, height: 0 }), 10, 10, VIEWPORT),
    null,
  );
});

test("an image with no intrinsic size yet falls back to the reported viewport", () => {
  const rect = { left: 0, top: 0, width: 1280, height: 800 };
  const at = toPage(frame(rect, { width: 0, height: 0 }), 640, 400, VIEWPORT);
  assert.deepEqual(at, { x: 640, y: 400 });
});
