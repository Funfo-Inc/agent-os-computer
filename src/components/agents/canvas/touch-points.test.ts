import assert from "node:assert/strict";
import { test } from "node:test";

import { addTouchPoint, captureTouchPoints, type TouchPoint } from "./touch-points";

// A pointerup that never reaches the canvas leaves a dead pointer id in the
// map. Capturing it throws NotFoundError (FUNFO-CONTROL-PLANE-G); these cover
// both ways the canvas now recovers.

function touch(pointerId: number, isPrimary: boolean) {
  return { pointerId, isPrimary, clientX: pointerId * 10, clientY: 0 };
}

/** Stands in for the canvas element: only `live` pointers can be captured. */
function element(live: number[]) {
  const captured: number[] = [];
  return {
    captured,
    setPointerCapture(id: number) {
      if (!live.includes(id)) throw new DOMException("The object can not be found here.", "NotFoundError");
      captured.push(id);
    },
  };
}

test("a first finger clears ids left behind by a missed pointerup", () => {
  const points = new Map<number, TouchPoint>([[7, { x: 0, y: 0 }]]);
  addTouchPoint(points, touch(9, true));
  assert.deepEqual([...points.keys()], [9]);
});

test("a second finger joins the first", () => {
  const points = new Map<number, TouchPoint>();
  addTouchPoint(points, touch(1, true));
  addTouchPoint(points, touch(2, false));
  assert.deepEqual([...points.keys()], [1, 2]);
});

test("capturing a pinch drops a dead pointer instead of throwing", () => {
  const points = new Map<number, TouchPoint>();
  addTouchPoint(points, touch(7, true));
  addTouchPoint(points, touch(9, false));
  const el = element([9]);
  captureTouchPoints(el, points);
  assert.deepEqual(el.captured, [9]);
  assert.deepEqual([...points.keys()], [9]);
});

test("a real two-finger pinch captures both fingers", () => {
  const points = new Map<number, TouchPoint>();
  addTouchPoint(points, touch(1, true));
  addTouchPoint(points, touch(2, false));
  const el = element([1, 2]);
  captureTouchPoints(el, points);
  assert.deepEqual(el.captured, [1, 2]);
  assert.equal(points.size, 2);
});
