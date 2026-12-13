import assert from "node:assert/strict";
import { test } from "node:test";

import {
  applyFilters,
  matchesQuery,
  operatorNeedsValue,
  operatorsForType,
  sortRows,
} from "./table-row-filters";
import type { CollectionColumn, DbRow } from "./types";

const fields: CollectionColumn[] = [
  { name: "name", type: "text" },
  { name: "amount", type: "number" },
  { name: "due", type: "date" },
  { name: "done", type: "boolean" },
  { name: "status", type: "select", options: ["open", "closed"] },
];

const row = (id: string, cells: DbRow["cells"]): DbRow => ({ id, cells });

const rows: DbRow[] = [
  row("r1", { name: "Acme Corp", amount: 100, due: "2026-07-01", done: true, status: "open" }),
  row("r2", { name: "Beta LLC", amount: 25, due: "2026-06-15", done: false, status: "closed" }),
  row("r3", { name: "acme retail", amount: "250", due: "2026-08-20", status: "open" }),
  row("r4", { name: "Delta", amount: null, due: null, done: false }),
];

test("text contains is case-insensitive", () => {
  const out = applyFilters(rows, fields, [{ field: "name", op: "contains", value: "ACME" }]);
  assert.deepEqual(out.map((r) => r.id), ["r1", "r3"]);
});

test("number comparisons coerce string cells", () => {
  const gt = applyFilters(rows, fields, [{ field: "amount", op: "gt", value: "50" }]);
  assert.deepEqual(gt.map((r) => r.id), ["r1", "r3"]);
  const eq = applyFilters(rows, fields, [{ field: "amount", op: "equals", value: "250" }]);
  assert.deepEqual(eq.map((r) => r.id), ["r3"]);
});

test("empty cells never match ordered comparisons", () => {
  const lt = applyFilters(rows, fields, [{ field: "amount", op: "lt", value: "1000" }]);
  assert.deepEqual(lt.map((r) => r.id), ["r1", "r2", "r3"]);
});

test("not_equals keeps rows with empty cells", () => {
  const out = applyFilters(rows, fields, [{ field: "amount", op: "not_equals", value: "100" }]);
  assert.deepEqual(out.map((r) => r.id), ["r2", "r3", "r4"]);
});

test("date comparisons parse ISO dates", () => {
  const out = applyFilters(rows, fields, [{ field: "due", op: "lt", value: "2026-07-15" }]);
  assert.deepEqual(out.map((r) => r.id), ["r1", "r2"]);
});

test("boolean checked/unchecked — a missing cell counts as unchecked", () => {
  const checked = applyFilters(rows, fields, [{ field: "done", op: "checked", value: "" }]);
  assert.deepEqual(checked.map((r) => r.id), ["r1"]);
  const unchecked = applyFilters(rows, fields, [{ field: "done", op: "unchecked", value: "" }]);
  assert.deepEqual(unchecked.map((r) => r.id), ["r2", "r3", "r4"]);
});

test("filters AND together", () => {
  const out = applyFilters(rows, fields, [
    { field: "status", op: "equals", value: "open" },
    { field: "amount", op: "gt", value: "150" },
  ]);
  assert.deepEqual(out.map((r) => r.id), ["r3"]);
});

test("a filter on a removed field matches nothing", () => {
  const out = applyFilters(rows, fields, [{ field: "ghost", op: "contains", value: "x" }]);
  assert.deepEqual(out, []);
});

test("contains folds full-width/half-width (NFKC) both ways", () => {
  const ja = [
    row("j1", { name: "ＡＢＣ商事" }),
    row("j2", { name: "ｱｸﾒ株式会社" }),
    row("j3", { name: "顧客リスト" }),
  ];
  // Half-width query finds the full-width cell, and vice versa.
  const ascii = applyFilters(ja, fields, [{ field: "name", op: "contains", value: "abc" }]);
  assert.deepEqual(ascii.map((r) => r.id), ["j1"]);
  const kana = applyFilters(ja, fields, [{ field: "name", op: "contains", value: "アクメ" }]);
  assert.deepEqual(kana.map((r) => r.id), ["j2"]);
  const halfKana = applyFilters(ja, fields, [{ field: "name", op: "contains", value: "ﾘｽﾄ" }]);
  assert.deepEqual(halfKana.map((r) => r.id), ["j3"]);
});

test("number filters coerce full-width digits", () => {
  const ja = [row("j1", { amount: "１００" }), row("j2", { amount: 25 })];
  const eq = applyFilters(ja, fields, [{ field: "amount", op: "equals", value: "100" }]);
  assert.deepEqual(eq.map((r) => r.id), ["j1"]);
  const gt = applyFilters(ja, fields, [{ field: "amount", op: "gt", value: "５０" }]);
  assert.deepEqual(gt.map((r) => r.id), ["j1"]);
});

test("quick search spans all cells, case-insensitive; blank matches all", () => {
  assert.equal(matchesQuery(rows[1]!, "beta"), true);
  assert.equal(matchesQuery(rows[1]!, "closed"), true);
  assert.equal(matchesQuery(rows[1]!, "acme"), false);
  assert.equal(matchesQuery(rows[1]!, "  "), true);
});

test("quick search is width-insensitive for Japanese text", () => {
  const ja = row("j1", { name: "ＡＢＣ商事", memo: "ｶﾀｶﾅのメモ" });
  assert.equal(matchesQuery(ja, "abc"), true);
  assert.equal(matchesQuery(ja, "商事"), true);
  assert.equal(matchesQuery(ja, "カタカナ"), true);
  assert.equal(matchesQuery(ja, "ﾒﾓ"), true);
  assert.equal(matchesQuery(ja, "売上"), false);
});

test("sortRows: numbers sort numerically, empty cells last, desc flips", () => {
  const asc = sortRows(rows, fields, { field: "amount", direction: "asc" });
  assert.deepEqual(asc.map((r) => r.id), ["r2", "r1", "r3", "r4"]);
  const desc = sortRows(rows, fields, { field: "amount", direction: "desc" });
  assert.deepEqual(desc.map((r) => r.id), ["r3", "r1", "r2", "r4"]);
});

test("sortRows: dates sort chronologically", () => {
  const asc = sortRows(rows, fields, { field: "due", direction: "asc" });
  assert.deepEqual(asc.map((r) => r.id), ["r2", "r1", "r3", "r4"]);
});

test("sortRows: text sorts case-insensitively and does not mutate the input", () => {
  const input = [...rows];
  const asc = sortRows(input, fields, { field: "name", direction: "asc" });
  assert.deepEqual(asc.map((r) => r.id), ["r1", "r3", "r2", "r4"]);
  assert.deepEqual(input.map((r) => r.id), ["r1", "r2", "r3", "r4"]);
});

test("null sort returns rows untouched", () => {
  assert.equal(sortRows(rows, fields, null), rows);
});

test("operator metadata drives the toolbar", () => {
  assert.deepEqual(operatorsForType("number"), ["equals", "not_equals", "gt", "lt"]);
  assert.deepEqual(operatorsForType("boolean"), ["checked", "unchecked"]);
  assert.deepEqual(operatorsForType("select"), ["contains", "equals", "not_equals"]);
  assert.equal(operatorNeedsValue("checked"), false);
  assert.equal(operatorNeedsValue("gt"), true);
});
