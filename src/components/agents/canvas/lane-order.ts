// The order of the agent cards under one person on the org chart.
//
// Where a card sits is decided by the layout from its place in the lane, so a
// person rearranges the chart by changing that order: they drag a card onto
// another place and the cards between the two move over. Each person keeps
// their own order per agent computer.
//
// Pure (no React, no DOM), so the rules can be tested directly.

import { rectCenter, type Point, type Rect } from "./sketch";

/** A card's saved place in its lane, by card key. Lower comes first. */
export type LaneRanks = Record<string, number>;

/**
 * `GET/PUT /api/agents/canvas-layout` stores a map of card key to `{ x, y }`.
 * Until 2026-12 that was a card's free position on the canvas, under the bare
 * card key. A rank is stored under this prefix as `{ x: rank, y: 0 }`, so the
 * positions saved before then are told apart and left out.
 */
const RANK_PREFIX = "rank:";

/** The ranks in a stored layout. Anything else in it is ignored. */
export function ranksFromStored(value: unknown): LaneRanks {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const ranks: LaneRanks = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!key.startsWith(RANK_PREFIX)) continue;
    const rank = (entry as { x?: unknown } | null)?.x;
    if (typeof rank === "number" && Number.isInteger(rank) && rank >= 0) {
      ranks[key.slice(RANK_PREFIX.length)] = rank;
    }
  }
  return ranks;
}

/** The ranks in the shape the layout route stores. */
export function ranksToStored(ranks: LaneRanks): Record<string, { x: number; y: number }> {
  return Object.fromEntries(
    Object.entries(ranks).map(([key, rank]) => [RANK_PREFIX + key, { x: rank, y: 0 }]),
  );
}

/**
 * A lane's cards in the person's order. Ranked cards come first, by rank; the
 * rest follow in the order they were given, so an agent added after the last
 * rearrangement lands at the end.
 */
export function orderByRank<T>(
  cards: readonly T[],
  keyOf: (card: T) => string,
  ranks: LaneRanks,
): T[] {
  return cards
    .map((card, index) => ({ card, index, rank: ranks[keyOf(card)] }))
    .sort((a, b) => {
      if (a.rank === undefined || b.rank === undefined) {
        if (a.rank === b.rank) return a.index - b.index;
        return a.rank === undefined ? 1 : -1;
      }
      return a.rank - b.rank || a.index - b.index;
    })
    .map((entry) => entry.card);
}

/** `cards` with the one at `from` moved to `to`; the cards between move over by one. */
export function moveCard<T>(cards: readonly T[], from: number, to: number): T[] {
  const out = [...cards];
  if (from < 0 || from >= out.length) return out;
  const [card] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, card!);
  return out;
}

/** Index of the place whose center is nearest to `point`, or -1 when there are none. */
export function nearestSlot(slots: readonly Rect[], point: Point): number {
  let best = -1;
  let bestDistance = Infinity;
  slots.forEach((slot, index) => {
    const center = rectCenter(slot);
    const distance = Math.hypot(center.x - point.x, center.y - point.y);
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  });
  return best;
}

/**
 * The ranks after a lane was put in the order `laneKeys`. Other lanes keep
 * theirs, and a rank whose card is no longer on the chart (`liveKeys`) is
 * dropped, so the saved map can't grow without end.
 */
export function ranksAfterReorder(
  ranks: LaneRanks,
  laneKeys: readonly string[],
  liveKeys: ReadonlySet<string>,
): LaneRanks {
  const next: LaneRanks = {};
  for (const [key, rank] of Object.entries(ranks)) {
    if (liveKeys.has(key)) next[key] = rank;
  }
  laneKeys.forEach((key, index) => {
    next[key] = index;
  });
  return next;
}
