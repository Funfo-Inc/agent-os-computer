/**
 * The arithmetic behind drawing on a picture (`image-markup-dialog.tsx`),
 * kept apart from the canvas so it can be tested.
 *
 * Strokes are stored in the PICTURE's own pixels, not the screen's: the same
 * stroke then draws on the fitted preview, on the full-size marks overlay and
 * on the marked-up copy without drifting.
 */

/** One pen-down to pen-up line: `[x0, y0, x1, y1, …]` in picture pixels. */
export type MarkupStroke = { color: string; points: number[] };

/**
 * The largest canvas every browser will make. iOS Safari stops at 16,777,216
 * pixels and hands back a blank canvas beyond it, without an error.
 */
export const MAX_CANVAS_PIXELS = 16_000_000;

/** A small picture is shown larger, but only so far before it turns to mush. */
const MAX_UPSCALE = 3;

/** The picture's on-screen size inside the space the dialog has for it. */
export function fitPicture(
  picture: { width: number; height: number },
  space: { width: number; height: number },
): { width: number; height: number; scale: number } {
  if (picture.width <= 0 || picture.height <= 0 || space.width <= 0 || space.height <= 0) {
    return { width: 0, height: 0, scale: 0 };
  }
  const scale = Math.min(space.width / picture.width, space.height / picture.height, MAX_UPSCALE);
  return {
    width: Math.max(1, Math.round(picture.width * scale)),
    height: Math.max(1, Math.round(picture.height * scale)),
    scale,
  };
}

/**
 * Pen width in picture pixels: a fixed share of the longer side, so a circle
 * drawn on a 4000-pixel photo is as visible in the result as one drawn on a
 * 1024-pixel image.
 */
export function strokeWidthFor(picture: { width: number; height: number }): number {
  return Math.max(3, Math.round(Math.max(picture.width, picture.height) / 170));
}

/**
 * How much the marked-up copy has to shrink to fit a canvas. 1 for nearly
 * every picture. Below 1 there is no marks overlay: it must match the
 * original pixel for pixel, and a canvas that size can't be made.
 */
export function exportScale(picture: { width: number; height: number }): number {
  const pixels = picture.width * picture.height;
  return pixels <= MAX_CANVAS_PIXELS ? 1 : Math.sqrt(MAX_CANVAS_PIXELS / pixels);
}

/** A pointer position on the fitted preview, as a point on the picture. */
export function toPicturePoint(
  pointer: { clientX: number; clientY: number },
  box: { left: number; top: number; width: number; height: number },
  picture: { width: number; height: number },
): [number, number] {
  const x = ((pointer.clientX - box.left) / box.width) * picture.width;
  const y = ((pointer.clientY - box.top) / box.height) * picture.height;
  return [
    Math.round(Math.min(picture.width, Math.max(0, x)) * 10) / 10,
    Math.round(Math.min(picture.height, Math.max(0, y)) * 10) / 10,
  ];
}

/**
 * Draw strokes with a 2D context already scaled so that one unit is one
 * picture pixel. Lines run through the midpoints of the recorded points,
 * which rounds off the corners a mouse leaves; a tap is a dot.
 */
export function drawStrokes(
  context: Pick<
    CanvasRenderingContext2D,
    | "beginPath"
    | "moveTo"
    | "lineTo"
    | "quadraticCurveTo"
    | "stroke"
    | "arc"
    | "fill"
    | "lineWidth"
    | "lineCap"
    | "lineJoin"
    | "strokeStyle"
    | "fillStyle"
  >,
  strokes: readonly MarkupStroke[],
  width: number,
): void {
  context.lineWidth = width;
  context.lineCap = "round";
  context.lineJoin = "round";
  for (const stroke of strokes) {
    const { points } = stroke;
    if (points.length < 2) continue;
    context.strokeStyle = stroke.color;
    context.fillStyle = stroke.color;
    context.beginPath();
    if (points.length === 2) {
      context.arc(points[0]!, points[1]!, width / 2, 0, Math.PI * 2);
      context.fill();
      continue;
    }
    context.moveTo(points[0]!, points[1]!);
    for (let i = 2; i < points.length - 2; i += 2) {
      const midX = (points[i]! + points[i + 2]!) / 2;
      const midY = (points[i + 1]! + points[i + 3]!) / 2;
      context.quadraticCurveTo(points[i]!, points[i + 1]!, midX, midY);
    }
    context.lineTo(points[points.length - 2]!, points[points.length - 1]!);
    context.stroke();
  }
}
