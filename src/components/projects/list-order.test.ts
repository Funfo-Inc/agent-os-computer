import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  DEFAULT_LIST_SORT,
  clampPage,
  compareBySort,
  formatListSort,
  pageCount,
  pageItems,
  pageRange,
  parseListPage,
  parseListSort,
  sortListItems,
  type ListSort,
} from "@/components/projects/list-order";

const item = (name: string, created?: string, updated?: string) => ({
  name,
  created_at: created,
  updated_at: updated,
});

const names = (sort: ListSort, items: ReturnType<typeof item>[]) =>
  sortListItems(items, (i) => i, sort).map((i) => i.name);

test("name sort collates numbers inside titles", () => {
  // The whole point of the Pages grid: `— 2026-08-9` must not sort after
  // `— 2026-08-10` just because "9" > "1" as characters.
  const items = [item("Digest — 2026-08-10"), item("Digest — 2026-08-9"), item("Digest — 2026-08-1")];
  assert.deepEqual(names({ key: "name", dir: "asc" }, items), [
    "Digest — 2026-08-1",
    "Digest — 2026-08-9",
    "Digest — 2026-08-10",
  ]);
  assert.deepEqual(names({ key: "name", dir: "desc" }, items), [
    "Digest — 2026-08-10",
    "Digest — 2026-08-9",
    "Digest — 2026-08-1",
  ]);
});

test("timestamps sort chronologically in both directions", () => {
  const items = [
    item("middle", "2026-08-10T00:00:00.000Z"),
    item("newest", "2026-08-20T00:00:00.000Z"),
    item("oldest", "2026-08-01T00:00:00.000Z"),
  ];
  assert.deepEqual(names({ key: "created", dir: "desc" }, items), ["newest", "middle", "oldest"]);
  assert.deepEqual(names({ key: "created", dir: "asc" }, items), ["oldest", "middle", "newest"]);
});

test("a timestamp with an offset compares against a UTC one correctly", () => {
  // Lexicographic compare would put the +09:00 string first; it is later.
  const items = [item("utc", undefined, "2026-08-10T00:30:00.000Z"), item("jst", undefined, "2026-08-10T09:00:00+09:00")];
  assert.deepEqual(names({ key: "updated", dir: "asc" }, items), ["jst", "utc"]);
});

test("rows with no timestamp sink to the bottom in both directions", () => {
  const items = [item("undated"), item("dated", "2026-08-01T00:00:00.000Z")];
  assert.deepEqual(names({ key: "created", dir: "desc" }, items), ["dated", "undated"]);
  assert.deepEqual(names({ key: "created", dir: "asc" }, items), ["dated", "undated"]);
});

test("an unparseable timestamp counts as missing, not as epoch zero", () => {
  const items = [item("broken", "not-a-date"), item("real", "2026-08-01T00:00:00.000Z")];
  assert.deepEqual(names({ key: "created", dir: "asc" }, items), ["real", "broken"]);
});

test("ties break by name so the order never wobbles between renders", () => {
  const stamp = "2026-08-01T00:00:00.000Z";
  const items = [item("b", stamp), item("a", stamp), item("c", stamp)];
  assert.deepEqual(names({ key: "created", dir: "desc" }, items), ["a", "b", "c"]);
});

test("sortListItems leaves the source array alone", () => {
  const items = [item("b"), item("a")];
  sortListItems(items, (i) => i, { key: "name", dir: "asc" });
  assert.deepEqual(items.map((i) => i.name), ["b", "a"]);
});

test("compareBySort is symmetric", () => {
  const a = item("a", "2026-08-01T00:00:00.000Z");
  const b = item("b", "2026-08-02T00:00:00.000Z");
  const sort: ListSort = { key: "created", dir: "desc" };
  assert.equal(Math.sign(compareBySort(a, b, sort)), -Math.sign(compareBySort(b, a, sort)));
});

test("sort round-trips through the URL param", () => {
  const fallback: ListSort = { key: "name", dir: "asc" };
  const sort: ListSort = { key: "updated", dir: "desc" };
  assert.equal(formatListSort(sort), "updated-desc");
  assert.deepEqual(parseListSort(formatListSort(sort), fallback), sort);
});

test("a junk sort param falls back instead of throwing the tab away", () => {
  const fallback: ListSort = { key: "name", dir: "asc" };
  for (const raw of [null, undefined, "", "sideways", "name-sideways", "size-asc", "name"]) {
    assert.deepEqual(parseListSort(raw, fallback), fallback);
  }
});

test("page maths", () => {
  assert.equal(pageCount(0, 48), 1); // an empty list still has a first page
  assert.equal(pageCount(48, 48), 1);
  assert.equal(pageCount(49, 48), 2);
  assert.equal(clampPage(9, 49, 48), 2); // past the end → last page
  assert.equal(clampPage(0, 49, 48), 1);
  assert.equal(clampPage(-3, 49, 48), 1);
  assert.equal(clampPage(Number.NaN, 49, 48), 1);
});

test("parseListPage accepts only real page numbers", () => {
  assert.equal(parseListPage("3"), 3);
  assert.equal(parseListPage("0"), 1);
  assert.equal(parseListPage("-2"), 1);
  assert.equal(parseListPage("banana"), 1);
  assert.equal(parseListPage(null), 1);
});

test("pageItems windows the list and never runs off either end", () => {
  const items = Array.from({ length: 5 }, (_, i) => i);
  assert.deepEqual(pageItems(items, 1, 2), [0, 1]);
  assert.deepEqual(pageItems(items, 3, 2), [4]);
  assert.deepEqual(pageItems(items, 99, 2), [4]); // clamped, not empty
  assert.deepEqual(pageItems([], 1, 2), []);
});

test("pageRange reads as the human count under the pager", () => {
  assert.deepEqual(pageRange(1, 271, 48), { from: 1, to: 48 });
  assert.deepEqual(pageRange(2, 271, 48), { from: 49, to: 96 });
  assert.deepEqual(pageRange(6, 271, 48), { from: 241, to: 271 });
  assert.deepEqual(pageRange(1, 0, 48), { from: 0, to: 0 });
});

test("every overview opens on the most recent edit first", () => {
  assert.deepEqual(DEFAULT_LIST_SORT, { key: "updated", dir: "desc" });
  const items = [item("older", "2026-01-01", "2026-03-01"), item("newest", "2026-02-01", "2026-04-01"), item("unstamped")];
  assert.deepEqual(names(DEFAULT_LIST_SORT, items), ["newest", "older", "unstamped"]);
  // Source tripwire: Pages (which lists the dashboards too) and Tables use
  // the shared default — no tab keeps a private one that could drift back to
  // "by name".
  for (const file of ["project-pages-overview.tsx", "project-tables-overview.tsx"]) {
    const src = readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
    assert.match(src, /useListControls\(DEFAULT_LIST_SORT\)/, file);
    assert.doesNotMatch(src, /_DEFAULT_SORT: ListSort = /, file);
  }
});
