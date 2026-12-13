/**
 * The height of an app embedded in a page.
 *
 * A static document cannot know how tall it wants to be, and one size never
 * suits both a KPI strip and a full dashboard. The height therefore belongs to
 * the PAGE — `[label](html:app.html?height=640)` — so everyone who opens the
 * page, a public link included, sees the same card: a writer drags the card's
 * bottom edge in the read view and the line is rewritten (page-embeds.ts);
 * a reader's drag adjusts only their own view. Pure rules here; the gesture
 * lives in embed-resize-handle.tsx.
 */

/** What an embed opens at when the line names no height. */
export const EMBED_HEIGHT_DEFAULT = 420;
/** Short enough for a strip of numbers, tall enough to still be a document. */
export const EMBED_HEIGHT_MIN = 160;
/** A sanity ceiling, not a design one: the page scrolls, a dashboard may be long. */
export const EMBED_HEIGHT_MAX = 4000;
/** One arrow-key press on the handle. */
export const EMBED_HEIGHT_STEP = 40;

export function clampEmbedHeight(value: number, maxHeight = EMBED_HEIGHT_MAX): number {
  const ceiling = Math.max(EMBED_HEIGHT_MIN, Math.min(EMBED_HEIGHT_MAX, Math.floor(maxHeight)));
  return Math.min(ceiling, Math.max(EMBED_HEIGHT_MIN, Math.round(Number.isFinite(value) ? value : EMBED_HEIGHT_DEFAULT)));
}

/** A `height=` param's value as a height, or null for garbage — never a
 * throw, never outside the bounds (a hand-edited line is clamped, not refused,
 * so the embed itself still renders). */
export function parseEmbedHeightParam(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const value = Number(raw.trim());
  if (!Number.isFinite(value) || value <= 0) return null;
  return clampEmbedHeight(value);
}

/**
 * Keyboard resizing on the handle. The handle is the card's BOTTOM edge, so
 * the arrow points where the edge goes: down grows the card, up shrinks it.
 * null for any other key.
 */
export function embedHeightAfterKey(key: string, current: number): number | null {
  if (key === "ArrowDown") return clampEmbedHeight(current + EMBED_HEIGHT_STEP);
  if (key === "ArrowUp") return clampEmbedHeight(current - EMBED_HEIGHT_STEP);
  return null;
}
