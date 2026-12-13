import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * Map of single-character grid keys → CSS color. Any character not present in
 * the palette (including `.` and spaces) renders as a transparent cell, so the
 * pixel maps in `sprites.ts` use `.` for empty space.
 */
export type PixelPalette = Record<string, string>;

/**
 * Renders a hand-authored pixel-art sprite as crisp SVG `<rect>` cells.
 *
 * A sprite is a `string[]` where each row is a line of single-character keys
 * (see `sprites.ts`). Each non-transparent character becomes one 1×1 rect on an
 * integer `viewBox`, with `shapeRendering="crispEdges"` so the art stays sharp
 * at any size and never anti-aliases into mush. The SVG fills its container, so
 * callers size it with `className` (e.g. `size-8`).
 */
export const PixelSprite = React.memo(function PixelSprite({
  grid,
  palette,
  title,
  className,
  preserveAspectRatio,
}: {
  grid: string[];
  palette: PixelPalette;
  title?: string;
  className?: string;
  /**
   * SVG `preserveAspectRatio`. Defaults to the SVG default (`xMidYMid meet`,
   * which keeps the art square and letterboxes). Pass `"none"` to stretch the
   * sprite to exactly fill its container — used by the office floor, whose grid
   * is sized to the container's aspect so the stretch is sub-pixel.
   */
  preserveAspectRatio?: string;
}) {
  const height = grid.length;
  const width = grid.reduce((max, row) => Math.max(max, row.length), 0);

  // Coalesce horizontal runs of the same colour into one wide rect. Pixel-art
  // floors/walls are long stretches of a single fill, so this collapses a row
  // of N cells into a handful of rects — keeping the high-resolution office
  // grid (tens of thousands of cells) cheap to render and re-render on resize.
  const rects: React.ReactNode[] = [];
  for (let y = 0; y < height; y += 1) {
    const row = grid[y] ?? "";
    let x = 0;
    while (x < row.length) {
      const fill = palette[row[x] ?? ""];
      if (!fill) {
        x += 1;
        continue;
      }
      let run = 1;
      while (x + run < row.length && palette[row[x + run] ?? ""] === fill) run += 1;
      rects.push(
        <rect key={`${x}-${y}`} x={x} y={y} width={run} height={1} fill={fill} />,
      );
      x += run;
    }
  }

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio={preserveAspectRatio}
      className={cn("block", className)}
      shapeRendering="crispEdges"
      role="img"
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {title ? <title>{title}</title> : null}
      {rects}
    </svg>
  );
});
