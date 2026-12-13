/**
 * Deterministic visual identity for Projects surfaces — no stored assets:
 * colors derive from stable strings, so a value always renders the same hue
 * everywhere, across sessions and clients.
 */

function hash(seed: string): number {
  let h = 0;
  for (const ch of seed) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return h;
}

/**
 * Pill classes for enumerated values (select cells, tags) — Notion-style soft
 * chips. Static class strings so Tailwind compiles them; the hue is stable per
 * value, so "enterprise" is the same color in every row and every table.
 */
const PILL_STYLES = [
  "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300",
  "bg-orange-500/15 text-orange-700 dark:text-orange-300",
  "bg-lime-500/15 text-lime-700 dark:text-lime-300",
] as const;

export function valuePill(value: string): string {
  return PILL_STYLES[hash(value) % PILL_STYLES.length];
}

/** True for machine-generated fallback titles — instant-created pages
 * (`untitled-<ts>`) and inline-added rows (`row-<ts>`). The runtime falls back
 * to the filename as a title, so surfaces must catch the pattern and show
 * "Untitled" instead of a slug. */
export function isGeneratedTitle(value: string): boolean {
  return /^(untitled|row)(-[a-z0-9]+)?$/.test(value);
}

/**
 * What to call a bundle file on screen. An app is a `.html` document whose
 * filename is the only name it has — an agent mints it (`sales-2026-07.html`,
 * `今日のToDo.html`) — so the extension comes off and the separators soften: to
 * a reader that file is "the 今日のToDo app", not a path, and `.html` is an
 * implementation detail of how apps are stored. Every surface that names one
 * (the Apps card, the breadcrumb leaf, the viewer's caption pill, the
 * discussion anchor) goes through here, so they all say the same thing.
 *
 * Everything else keeps its filename: for a `.csv` or a `.png` the extension
 * IS part of what the file is, and hiding it would only make two files with
 * the same stem indistinguishable.
 */
export function assetDisplayName(path: string): string {
  const name = path.split("/").pop() ?? path;
  if (!/\.html?$/i.test(name)) return name;
  const base = name.replace(/\.html?$/i, "");
  const spaced = base.replace(/[-_]+/g, " ").trim();
  return spaced.length === 0 ? base : spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
