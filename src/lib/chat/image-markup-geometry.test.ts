import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MAX_CANVAS_PIXELS,
  drawStrokes,
  exportScale,
  fitPicture,
  strokeWidthFor,
  toPicturePoint,
} from "./image-markup-geometry";

test("the picture fits its space and keeps its shape", () => {
  assert.deepEqual(fitPicture({ width: 1536, height: 1024 }, { width: 768, height: 900 }), {
    width: 768,
    height: 512,
    scale: 0.5,
  });
  // The tighter side decides.
  const tall = fitPicture({ width: 1024, height: 1536 }, { width: 2000, height: 768 });
  assert.equal(tall.height, 768);
  assert.equal(tall.width, 512);
});

test("a small picture is enlarged, but not without limit", () => {
  const fit = fitPicture({ width: 100, height: 100 }, { width: 2000, height: 2000 });
  assert.deepEqual(fit, { width: 300, height: 300, scale: 3 });
});

test("nothing to fit until both the picture and the space have a size", () => {
  assert.equal(fitPicture({ width: 0, height: 10 }, { width: 100, height: 100 }).width, 0);
  assert.equal(fitPicture({ width: 10, height: 10 }, { width: 0, height: 100 }).width, 0);
});

test("the pen is a share of the picture, with a floor", () => {
  assert.equal(strokeWidthFor({ width: 1536, height: 1024 }), 9);
  assert.equal(strokeWidthFor({ width: 4000, height: 3000 }), 24);
  assert.equal(strokeWidthFor({ width: 200, height: 100 }), 3);
});

test("only a picture too large for a canvas is shrunk on export", () => {
  assert.equal(exportScale({ width: 3840, height: 2160 }), 1);
  assert.equal(exportScale({ width: 4000, height: 4000 }), 1);
  const scale = exportScale({ width: 8000, height: 6000 });
  assert.ok(scale < 1);
  assert.ok(8000 * scale * 6000 * scale <= MAX_CANVAS_PIXELS + 1);
});

test("a pointer on the fitted preview lands on the same spot of the picture", () => {
  const box = { left: 100, top: 50, width: 768, height: 512 };
  const picture = { width: 1536, height: 1024 };
  assert.deepEqual(toPicturePoint({ clientX: 100, clientY: 50 }, box, picture), [0, 0]);
  assert.deepEqual(toPicturePoint({ clientX: 484, clientY: 306 }, box, picture), [768, 512]);
  // Dragging past the edge stays on the picture.
  assert.deepEqual(toPicturePoint({ clientX: 5000, clientY: -20 }, box, picture), [1536, 0]);
});

type Call = [string, ...number[]];

function recorder() {
  const calls: Call[] = [];
  const styles: string[] = [];
  const context = {
    lineWidth: 0,
    lineCap: "butt" as CanvasLineCap,
    lineJoin: "miter" as CanvasLineJoin,
    fillStyle: "" as string | CanvasGradient | CanvasPattern,
    _stroke: "" as string | CanvasGradient | CanvasPattern,
    get strokeStyle() {
      return this._stroke;
    },
    set strokeStyle(value: string | CanvasGradient | CanvasPattern) {
      this._stroke = value;
      styles.push(String(value));
    },
    beginPath: () => calls.push(["beginPath"]),
    moveTo: (x: number, y: number) => calls.push(["moveTo", x, y]),
    lineTo: (x: number, y: number) => calls.push(["lineTo", x, y]),
    quadraticCurveTo: (cx: number, cy: number, x: number, y: number) =>
      calls.push(["quadraticCurveTo", cx, cy, x, y]),
    stroke: () => calls.push(["stroke"]),
    arc: (x: number, y: number, radius: number) => calls.push(["arc", x, y, radius]),
    fill: () => calls.push(["fill"]),
  };
  return { context, calls, styles };
}

test("a tap is a dot; a drag is one rounded line that ends where the pen lifted", () => {
  const { context, calls, styles } = recorder();
  drawStrokes(
    context,
    [
      { color: "#ef4444", points: [10, 10] },
      { color: "#3b82f6", points: [0, 0, 10, 0, 10, 10, 20, 10] },
      { color: "#000000", points: [] },
    ],
    8,
  );
  assert.equal(context.lineWidth, 8);
  assert.equal(context.lineCap, "round");
  assert.deepEqual(styles, ["#ef4444", "#3b82f6"]);
  assert.deepEqual(calls, [
    ["beginPath"],
    ["arc", 10, 10, 4],
    ["fill"],
    ["beginPath"],
    ["moveTo", 0, 0],
    ["quadraticCurveTo", 10, 0, 10, 5],
    ["quadraticCurveTo", 10, 10, 15, 10],
    ["lineTo", 20, 10],
    ["stroke"],
  ]);
});
