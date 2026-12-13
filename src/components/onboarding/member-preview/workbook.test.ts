import assert from "node:assert/strict";
import { test } from "node:test";
import * as XLSX from "xlsx";

import {
  budgetTotal,
  createBudgetWorkbook,
  lineTotal,
  type BudgetRow,
  type PreviewLocale,
} from "./workbook";

const EXPORTED_AT = new Date("2026-09-26T08:30:00.000Z");
const ROWS: BudgetRow[] = [
  { id: "materials", item: "Materials", quantity: 3, unitCost: 19.99 },
  { id: "sample", item: "Sample", quantity: 1.5, unitCost: 0.07 },
];

test("workbook round-trip retains formulas, cached totals and usable sheet metadata", () => {
  const result = createBudgetWorkbook(ROWS, "en", EXPORTED_AT);
  assert.ok(result.bytes instanceof ArrayBuffer);
  assert.equal(new Uint8Array(result.bytes)[0], 0x50);
  assert.equal(new Uint8Array(result.bytes)[1], 0x4b);
  assert.equal(result.filename, "project-budget-2026-09-26.xlsx");
  assert.equal(result.total, 60.08);
  const workbook = XLSX.read(result.bytes, {
    type: "array",
    cellFormula: true,
    cellNF: true,
  });
  assert.deepEqual(workbook.SheetNames, ["Budget", "Summary"]);
  const budget = workbook.Sheets.Budget;
  assert.equal(budget.D2.f, "ROUND(B2*C2,2)");
  assert.equal(budget.D2.v, 59.97);
  assert.equal(budget.D3.v, 0.11);
  assert.equal(budget.D4.f, "ROUND(SUM(D2:D3),2)");
  assert.equal(budget.D4.v, 60.08);
  assert.equal(budget["!autofilter"]?.ref, "A1:D3");
  assert.equal(workbook.Sheets.Summary.B4.f, "ROUND('Budget'!D4,2)");
  assert.equal(workbook.Sheets.Summary.B4.v, 60.08);
  assert.equal(workbook.Sheets.Summary.B5.v, EXPORTED_AT.toISOString());
  assert.match(XLSX.utils.sheet_to_html(budget), /60\.08/);
});

test("all locales localize the workbook while keeping amounts in USD", () => {
  const expected = {
    en: ["Budget", "Summary"],
    ja: ["予算", "サマリー"],
    "zh-CN": ["预算", "汇总"],
  };
  for (const locale of Object.keys(expected) as PreviewLocale[]) {
    const result = createBudgetWorkbook(ROWS, locale, EXPORTED_AT);
    const workbook = XLSX.read(result.bytes, { type: "array", cellNF: true });
    assert.deepEqual(workbook.SheetNames, expected[locale]);
    assert.deepEqual(result.sheetNames, expected[locale]);
    const [budget, summary] = workbook.SheetNames.map(
      (name) => workbook.Sheets[name],
    );
    assert.equal(summary.B2.v, "USD");
    assert.equal(summary.B4.v, 60.08);
    assert.match(summary.B4.f!, new RegExp(`'${expected[locale][0]}'!D4`));
    assert.match(budget.C2.z!, /USD/);
  }
});

test("user-entered formula-like names stay literal text after serialization", () => {
  const names = [
    '=HYPERLINK("https://example.invalid","click")',
    "+SUM(A1:A2)",
    "-1+2",
    "@SUM(A1:A2)",
  ];
  const result = createBudgetWorkbook(
    names.map((item, index) => ({
      id: String(index),
      item,
      quantity: 1,
      unitCost: 1,
    })),
    "en",
    EXPORTED_AT,
  );
  const sheet = XLSX.read(result.bytes, { type: "array", cellFormula: true })
    .Sheets.Budget;
  for (const [index, item] of names.entries()) {
    assert.equal(sheet[`A${index + 2}`].t, "s");
    assert.equal(sheet[`A${index + 2}`].v, item);
    assert.equal(sheet[`A${index + 2}`].f, undefined);
    assert.equal(sheet[`A${index + 2}`].l, undefined);
  }
});

test("known decimal calculations round each line before summing", () => {
  assert.equal(lineTotal({ quantity: 1.5, unitCost: 0.07 }), 0.11);
  assert.equal(budgetTotal([ROWS[1], { ...ROWS[1], id: "other" }]), 0.22);
  assert.equal(lineTotal({ quantity: 0, unitCost: 100 }), 0);
  assert.equal(
    lineTotal({ quantity: 10_000, unitCost: 1_000_000 }),
    10_000_000_000,
  );
});

test("invalid workbook input fails before export", () => {
  const invalidRows: BudgetRow[][] = [
    [],
    Array.from({ length: 201 }, (_, index) => ({
      ...ROWS[0],
      id: String(index),
    })),
    [ROWS[0], { ...ROWS[0] }],
    [{ ...ROWS[0], id: " " }],
    [{ ...ROWS[0], item: " " }],
    [{ ...ROWS[0], item: "a".repeat(161) }],
    [{ ...ROWS[0], item: "hidden\u0000value" }],
    [{ ...ROWS[0], quantity: -1 }],
    [{ ...ROWS[0], quantity: Number.NaN }],
    [{ ...ROWS[0], quantity: 10_001 }],
    [{ ...ROWS[0], quantity: 0.001 }],
    [{ ...ROWS[0], unitCost: Number.POSITIVE_INFINITY }],
    [{ ...ROWS[0], unitCost: 1_000_001 }],
    [{ ...ROWS[0], unitCost: 1.234 }],
  ];
  for (const rows of invalidRows)
    assert.throws(
      () => createBudgetWorkbook(rows, "en", EXPORTED_AT),
      RangeError,
    );
  assert.throws(
    () => createBudgetWorkbook(ROWS, "en", new Date("invalid")),
    RangeError,
  );
  assert.throws(
    () => createBudgetWorkbook(ROWS, "fr" as PreviewLocale, EXPORTED_AT),
    RangeError,
  );
});
