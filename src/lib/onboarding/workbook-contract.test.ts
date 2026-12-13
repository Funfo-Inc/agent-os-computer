import assert from "node:assert/strict";
import { test } from "node:test";
import * as XLSX from "xlsx";
import { unzipSync, zipSync } from "fflate";
import { WORKBOOK_ZIP_LIMITS } from "./workbook-zip";
import { officeWorkbook } from "./__fixtures__/workbook";
import { ONBOARDING_COPY, onboardingBudgetRows } from "./copy";
import {
  budgetLineCents,
  budgetSnapshot,
  validateBudgetWorkbook,
  workbookBrief,
} from "./workbook-contract";

test("snapshot reads exact localized fields and rejects incomplete or coerced Table cells", () => {
  for (const locale of ["en", "ja", "zh-CN"] as const) {
    const rows = onboardingBudgetRows(locale);
    const snapshot = budgetSnapshot(rows, locale);
    assert.equal(snapshot.rows.length, 3);
    assert.equal(
      snapshot.rows.reduce((sum, row) => sum + budgetLineCents(row), 0),
      50400,
    );
    const fields = ONBOARDING_COPY[locale];
    for (const cells of [
      {},
      { [fields.item]: "Item", [fields.quantity]: "2", [fields.unitCost]: 3 },
      { [fields.item]: "", [fields.quantity]: 2, [fields.unitCost]: 3 },
      {
        [fields.item]: "Item",
        [fields.quantity]: 2,
        [fields.unitCost]: Number.NaN,
      },
      { [fields.item]: "Item", [fields.quantity]: 2, [fields.unitCost]: 3.001 },
    ]) {
      assert.throws(
        () => budgetSnapshot([{ cells }], locale),
        /budget_cells_invalid/,
      );
    }
  }
  for (const rows of [null, [], Array.from({ length: 201 }, () => ({}))])
    assert.throws(() => budgetSnapshot(rows, "en"), /budget_rows_invalid/);
});

test("Office bytes must contain matching literal data, supported formulas and correct cached rounded totals", () => {
  const snapshot = budgetSnapshot(
    [
      {
        cells: {
          Item: '=HYPERLINK("data")',
          Quantity: 0.29,
          "Unit cost (USD)": 0.5,
        },
      },
    ],
    "en",
  );
  assert.equal(budgetLineCents(snapshot.rows[0]!), 15);
  assert.doesNotThrow(() =>
    validateBudgetWorkbook(officeWorkbook(snapshot), snapshot),
  );
  for (const mutate of [
    (book: XLSX.WorkBook) => {
      book.Sheets.Budget!.D2.v = 0.14;
    },
    (book: XLSX.WorkBook) => {
      delete book.Sheets.Budget!.D2.f;
    },
    (book: XLSX.WorkBook) => {
      book.Sheets.Budget!.D2.f = 'WEBSERVICE("https://invalid")';
    },
    (book: XLSX.WorkBook) => {
      book.Sheets.Summary!.B2.v = 0.2;
    },
    (book: XLSX.WorkBook) => {
      book.Sheets.Budget!.A2.f = "1+1";
    },
    (book: XLSX.WorkBook) => {
      book.Sheets.Budget!.A2.l = { Target: "https://invalid" };
    },
    (book: XLSX.WorkBook) => {
      book.Sheets.Summary!.C2 = { t: "e", v: 7 };
      book.Sheets.Summary!["!ref"] = "A1:C2";
    },
    (book: XLSX.WorkBook) => {
      XLSX.utils.book_append_sheet(book, {}, "Hidden data");
    },
  ])
    assert.throws(
      () => validateBudgetWorkbook(officeWorkbook(snapshot, mutate), snapshot),
      /workbook_/,
    );
  assert.throws(
    () =>
      validateBudgetWorkbook(
        Buffer.from("CSV is not an Excel workbook"),
        snapshot,
      ),
    /workbook_size_invalid/,
  );
});

test("every Office brief preserves the isolated snapshot and fixed output instructions", () => {
  const snapshot = budgetSnapshot(onboardingBudgetRows("en"), "en");
  for (const locale of ["en", "ja", "zh-CN"] as const) {
    const brief = workbookBrief(
      snapshot,
      "onboarding/id/event-budget.xlsx",
      locale,
    );
    assert.ok(brief.includes(JSON.stringify(snapshot)));
    assert.ok(brief.includes(`SUM(Budget!D2:D${snapshot.rows.length + 1})`));
    for (const token of [
      "Budget",
      "Summary",
      "ROUND(B2*C2,2)",
      "drive_upload",
      "onboarding/id/event-budget.xlsx",
    ])
      assert.ok(brief.includes(token));
  }
});

test("a tiny compressed workbook cannot hide an oversized unused ZIP member", () => {
  const snapshot = budgetSnapshot(onboardingBudgetRows("en"), "en");
  const files = unzipSync(officeWorkbook(snapshot));
  files["xl/unreferenced.bin"] = new Uint8Array(
    WORKBOOK_ZIP_LIMITS.entryBytes + 1,
  );
  const bytes = zipSync(files, { level: 9 });
  assert.ok(bytes.length < 20_000);
  assert.throws(
    () => validateBudgetWorkbook(bytes, snapshot),
    /workbook_size_invalid/,
  );
});
