/**
 * Pixel-art glyphs for graph nodes: chunky shapes snapped to a 12×12 integer
 * grid, drawn with hard edges and never anti-aliased.
 *
 * The last of the pixel vocabulary in the shell — the nav icons that shared it
 * have been replaced by the drawn emblem set (`components/icons/emblems.tsx`).
 * The graph is its own surface and reads as deliberately different from the
 * chrome around it.
 *
 * They are `string[]` pixel maps (`#` = filled, `.` = transparent, the
 * `sprites.ts` convention) because they feed two renderers — `PixelSprite` for
 * the legend and cards, and `glyphPath` for the nodes in the SVG. Authoring them
 * as maps keeps both in lockstep with one source of truth.
 *
 * Every glyph must be exactly 12 rows of exactly 12 characters; the parity
 * test next to this file enforces it, since both renderers assume a square grid.
 */

import type { GraphEntityKind } from "./project-graph-model";

export const PIXEL_GLYPH_SIZE = 12;
export const PIXEL_GLYPH_FILLED = "#";

/** Pages (and any user-defined frontmatter type): a document outline with
 * three text lines — the lightest silhouette of the three, so the leaves of
 * the graph stay quiet next to its Table hubs. */
const PAGE_GLYPH: string[] = [
  "............",
  "..########..",
  "..#......#..",
  "..#.####.#..",
  "..#......#..",
  "..#.####.#..",
  "..#......#..",
  "..#.###..#..",
  "..#......#..",
  "..########..",
  "............",
  "............",
];

/** Tables: a 3-column grid with a solid 2px header band — the widest, densest
 * mark, so table hubs read as the heavy nodes they usually are. */
const TABLE_GLYPH: string[] = [
  "............",
  "............",
  ".##########.",
  ".##########.",
  ".#..#..#..#.",
  ".#..#..#..#.",
  ".##########.",
  ".#..#..#..#.",
  ".#..#..#..#.",
  ".##########.",
  "............",
  "............",
];

/** Rows: one band lifted straight out of the Table glyph, at the same width
 * and cell rhythm — a row visibly belongs to its table. Five rows tall rather
 * than the four the Table's own bands use: a 4-tall outline thins out to
 * nothing once a node is far from the camera, and rows are the kind a graph
 * has most of. */
const ROW_GLYPH: string[] = [
  "............",
  "............",
  "............",
  "............",
  ".##########.",
  ".#..#..#..#.",
  ".#..#..#..#.",
  ".#..#..#..#.",
  ".##########.",
  "............",
  "............",
  "............",
];

/** Folders: a tabbed outline, as quiet as a Page, since they only hold things. */
const FOLDER_GLYPH: string[] = [
  "............",
  "............",
  ".####.......",
  ".#..#######.",
  ".#........#.",
  ".#........#.",
  ".#........#.",
  ".#........#.",
  ".##########.",
  "............",
  "............",
  "............",
];

/** The empty-state mark: two nodes branching into a root, with the links
 * drawn as pixel stairs. Not a node kind — it stands in for the whole graph
 * when there is nothing to map yet. */
export const GRAPH_EMPTY_GLYPH: string[] = [
  "............",
  ".##......##.",
  ".##......##.",
  "..##....##..",
  "...##..##...",
  "....####....",
  ".....##.....",
  ".....##.....",
  "....####....",
  "....####....",
  "............",
  "............",
];

/** The glyph for a kind of thing. Every Page shares the document, whatever its
 * frontmatter `type`: color now says which branch, and the card says the type. */
export function glyphForKind(kind: GraphEntityKind): string[] {
  if (kind === "table") return TABLE_GLYPH;
  if (kind === "row") return ROW_GLYPH;
  if (kind === "folder") return FOLDER_GLYPH;
  if (kind === "project") return GRAPH_EMPTY_GLYPH;
  return PAGE_GLYPH;
}

/** One SVG path for a glyph, horizontal runs merged: fewer points to draw, and
 * no hairline seams between cells when the graph is zoomed. */
export function glyphPath(grid: readonly string[]): string {
  const parts: string[] = [];
  grid.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (row[x] !== PIXEL_GLYPH_FILLED) {
        x += 1;
        continue;
      }
      let run = 1;
      while (row[x + run] === PIXEL_GLYPH_FILLED) run += 1;
      parts.push(`M${x} ${y}h${run}v1h-${run}z`);
      x += run;
    }
  });
  return parts.join("");
}

/** All glyphs, for the parity test. */
export const ALL_GLYPHS: Record<string, string[]> = {
  page: PAGE_GLYPH,
  table: TABLE_GLYPH,
  row: ROW_GLYPH,
  folder: FOLDER_GLYPH,
  empty: GRAPH_EMPTY_GLYPH,
};
