/**
 * Ordering and paging for the Pages / Tables / Apps overviews.
 *
 * All three tabs render one flat list of everything a Project holds, in
 * whatever order the runtime happened to return (`ORDER BY path` for Pages,
 * `ORDER BY created_at` for Tables, newest-updated for assets). That is fine
 * for a Project with a dozen pages and useless for one an agent writes to
 * daily: the thing you came for sits somewhere in a wall of identical cards,
 * and every card is in the DOM whether or not it is on screen.
 *
 * The three surfaces share this module rather than each growing its own
 * comparator, so "newest first" means the same thing in all of them and the
 * `?sort=` / `?p=` values are interchangeable — and they open on the same
 * order, {@link DEFAULT_LIST_SORT}: the thing that changed last, first.
 *
 * Pure functions only — the URL plumbing and the controls live in
 * `project-list-controls.tsx`, which is what makes this file testable.
 */

export type ListSortKey = "name" | "created" | "updated";
export type ListSortDir = "asc" | "desc";
export type ListSort = { key: ListSortKey; dir: ListSortDir };

/** What every overview maps its own row onto so one comparator serves all. */
export type SortableFields = {
  /** What the reader sees on the card — the title, not the storage path. */
  name: string;
  created_at?: string | null;
  updated_at?: string | null;
};

/**
 * What every overview opens on: the most recent edit first. A Project an
 * agent writes to daily puts what just changed at the top — on Pages, Tables
 * and Apps alike, so the reader never has to remember which tab sorts how.
 * (Until 2026-09-15 each tab kept its historical order: Pages by name, Tables
 * by creation. Asked for: "most recent edit first instead of order by name".)
 */
export const DEFAULT_LIST_SORT: ListSort = { key: "updated", dir: "desc" };

/** How many cards/rows one page of an overview holds. */
export const LIST_PAGE_SIZE = 48;

const SORT_KEYS: readonly ListSortKey[] = ["name", "created", "updated"];

// Numeric collation so `Digest — 2026-08-9` sorts before `— 2026-08-10`, and
// base sensitivity so case never decides the order of two titles.
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Epoch ms, or null when the field is absent or not a date we can read. */
function timeOf(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? null : ms;
}

export function compareBySort(a: SortableFields, b: SortableFields, sort: ListSort): number {
  const byName = () => collator.compare(a.name, b.name);
  if (sort.key === "name") {
    const order = byName();
    return sort.dir === "asc" ? order : -order;
  }
  const field = sort.key === "created" ? "created_at" : "updated_at";
  const at = timeOf(a[field]);
  const bt = timeOf(b[field]);
  // A row the runtime never stamped has no place on a timeline. It sinks to
  // the bottom in *both* directions rather than claiming to be the oldest
  // (asc) or the newest (desc) — an unknown date is not a date.
  if (at === null && bt === null) return byName();
  if (at === null) return 1;
  if (bt === null) return -1;
  if (at === bt) return byName();
  return sort.dir === "asc" ? at - bt : bt - at;
}

/** A sorted copy — the caller's array (react-query's cache) is never mutated. */
export function sortListItems<T>(
  items: readonly T[],
  fields: (item: T) => SortableFields,
  sort: ListSort,
): T[] {
  return [...items].sort((a, b) => compareBySort(fields(a), fields(b), sort));
}

export function formatListSort(sort: ListSort): string {
  return `${sort.key}-${sort.dir}`;
}

/**
 * `sort=updated-desc` → the sort. Anything unrecognized — a hand-typed URL, a
 * value from a later version of this menu — falls back rather than throwing a
 * whole tab away over a query param.
 */
export function parseListSort(raw: string | null | undefined, fallback: ListSort): ListSort {
  if (!raw) return fallback;
  const [key, dir] = raw.split("-");
  if (!SORT_KEYS.includes(key as ListSortKey)) return fallback;
  if (dir !== "asc" && dir !== "desc") return fallback;
  return { key: key as ListSortKey, dir };
}

/** Pages are 1-based everywhere — in the URL, in the pager, in this module. */
export function pageCount(total: number, size: number = LIST_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / size));
}

/** Keeps a page number inside the list it addresses (deleted rows shrink it). */
export function clampPage(page: number, total: number, size: number = LIST_PAGE_SIZE): number {
  if (!Number.isFinite(page)) return 1;
  return Math.min(Math.max(Math.trunc(page), 1), pageCount(total, size));
}

/** `?p=3` → 3. Junk, zero, and negatives all mean the first page. */
export function parseListPage(raw: string | null | undefined): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  return Number.isNaN(parsed) || parsed < 1 ? 1 : parsed;
}

export function pageItems<T>(
  items: readonly T[],
  page: number,
  size: number = LIST_PAGE_SIZE,
): T[] {
  const start = (clampPage(page, items.length, size) - 1) * size;
  return items.slice(start, start + size);
}

/** 1-based inclusive bounds for "Showing 49–96 of 271"; empty lists read 0–0. */
export function pageRange(
  page: number,
  total: number,
  size: number = LIST_PAGE_SIZE,
): { from: number; to: number } {
  if (total === 0) return { from: 0, to: 0 };
  const start = (clampPage(page, total, size) - 1) * size;
  return { from: start + 1, to: Math.min(start + size, total) };
}
