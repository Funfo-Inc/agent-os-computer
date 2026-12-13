/**
 * Where everything sits in the welcome's small organization chart: the person
 * on top, their agents in rows under them. No drawing here, so the tests run
 * it directly; `welcome-org-chart.tsx` draws what this returns.
 *
 * It is not the HQ chart's layout (`org-tree-layout.ts`). That one is made
 * for a canvas a person pans around: 120px between a person and their agents,
 * an arrow to every agent. In the welcome it took half the window and pushed
 * the list of agents to add below the fold, and with two rows its arrows to
 * the second row ran through the first row's cards, which read as one agent
 * managing another. Here:
 *
 * - The agents are narrow tiles, so five fit in one row at the welcome's
 *   width and the chart is about 250px tall.
 * - The person joins the first row with a short stem, one bar and a drop to
 *   each tile. Nothing is drawn below the top of the first row, so no line
 *   can cross a tile. A second row sits under the first with no lines of its
 *   own: the group reads as the person's agents.
 */
export type Box = { x: number; y: number; w: number; h: number };
export type Line = { x1: number; y1: number; x2: number; y2: number };

export type WelcomeChartLayout = {
  width: number;
  height: number;
  person: Box;
  /** One per agent, in the order given. */
  tiles: Box[];
  /** The stem, the bar and the drops. */
  lines: Line[];
  cols: number;
  rows: number;
};

export const WELCOME_CHART = {
  pad: 16,
  person: { w: 220, h: 68 },
  /** Between tiles, both ways. */
  gap: 12,
  tile: { min: 118, max: 152, h: 108 },
  /** From the person down to the bar, and from the bar down to a tile. */
  stem: 16,
  drop: 16,
} as const;

export function layoutWelcomeChart(count: number, width: number): WelcomeChartLayout {
  const { pad, gap, tile, stem, drop } = WELCOME_CHART;
  const agents = Math.max(0, Math.floor(count));
  const inner = Math.max(tile.min, Math.floor(width) - 2 * pad);
  const chartWidth = inner + 2 * pad;

  const personW = Math.min(WELCOME_CHART.person.w, inner);
  const person: Box = { x: (chartWidth - personW) / 2, y: pad, w: personW, h: WELCOME_CHART.person.h };
  if (agents === 0) {
    return { width: chartWidth, height: pad + person.h + pad, person, tiles: [], lines: [], cols: 0, rows: 0 };
  }

  const fit = Math.max(1, Math.floor((inner + gap) / (tile.min + gap)));
  const cols = Math.min(agents, fit);
  const tileW = Math.min(tile.max, Math.floor((inner - (cols - 1) * gap) / cols));
  const rows = Math.ceil(agents / cols);

  const barY = pad + person.h + stem;
  const top = barY + drop;
  const tiles: Box[] = [];
  for (let index = 0; index < agents; index += 1) {
    const row = Math.floor(index / cols);
    const inRow = Math.min(cols, agents - row * cols);
    const rowW = inRow * tileW + (inRow - 1) * gap;
    const x = (chartWidth - rowW) / 2 + (index - row * cols) * (tileW + gap);
    tiles.push({ x, y: top + row * (tile.h + gap), w: tileW, h: tile.h });
  }

  const centerX = chartWidth / 2;
  const firstRow = tiles.slice(0, cols);
  const centers = firstRow.map((box) => box.x + box.w / 2);
  const lines: Line[] = [{ x1: centerX, y1: pad + person.h, x2: centerX, y2: barY }];
  if (centers.length > 1) lines.push({ x1: centers[0]!, y1: barY, x2: centers.at(-1)!, y2: barY });
  for (const x of centers) lines.push({ x1: x, y1: barY, x2: x, y2: top });

  return {
    width: chartWidth,
    height: top + rows * tile.h + (rows - 1) * gap + pad,
    person,
    tiles,
    lines,
    cols,
    rows,
  };
}
