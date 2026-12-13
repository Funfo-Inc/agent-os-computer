import * as XLSX from "xlsx";

export type PreviewLocale = "en" | "ja" | "zh-CN";

export type BudgetRow = {
  id: string;
  item: string;
  quantity: number;
  unitCost: number;
};

const MAX_ROWS = 200;
const MAX_QUANTITY = 10_000;
const MAX_UNIT_COST = 1_000_000;
const USD_FORMAT = '"USD" #,##0.00';
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;

const COPY = {
  en: {
    budget: "Budget",
    summary: "Summary",
    title: "Project budget",
    item: "Item",
    quantity: "Quantity",
    unitCost: "Unit cost (USD)",
    lineTotal: "Line total (USD)",
    total: "Total",
    currency: "Currency",
    items: "Line items",
    exportedAt: "Exported at (UTC)",
    note: "Note",
    sample:
      "Sample workbook from the Agent OS design preview. All amounts are in USD.",
  },
  ja: {
    budget: "予算",
    summary: "サマリー",
    title: "プロジェクト予算",
    item: "項目",
    quantity: "数量",
    unitCost: "単価 (USD)",
    lineTotal: "金額 (USD)",
    total: "合計",
    currency: "通貨",
    items: "項目数",
    exportedAt: "出力日時 (UTC)",
    note: "備考",
    sample: "Agent OS デザインプレビューのサンプルです。すべての金額は USD です。",
  },
  "zh-CN": {
    budget: "预算",
    summary: "汇总",
    title: "项目预算",
    item: "项目",
    quantity: "数量",
    unitCost: "单价 (USD)",
    lineTotal: "金额 (USD)",
    total: "合计",
    currency: "币种",
    items: "项目数",
    exportedAt: "导出时间 (UTC)",
    note: "备注",
    sample: "来自 Agent OS 设计预览的示例工作簿。所有金额均为 USD。",
  },
} satisfies Record<PreviewLocale, Record<string, string>>;

/** Integer hundredths keep the known sample's cached formula results exact. */
function hundredths(value: number, maximum: number, field: string): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > maximum
  ) {
    throw new RangeError(
      `${field} must be a finite number between 0 and ${maximum}.`,
    );
  }
  const scaled = value * 100;
  const rounded = Math.round(scaled);
  // Permit normal binary floating-point noise, but not a third decimal place.
  if (
    Math.abs(scaled - rounded) >
    Math.max(1, Math.abs(scaled)) * Number.EPSILON * 8
  ) {
    throw new RangeError(`${field} must have at most two decimal places.`);
  }
  return rounded;
}

function lineCents(row: Pick<BudgetRow, "quantity" | "unitCost">): number {
  const quantity = hundredths(row.quantity, MAX_QUANTITY, "Quantity");
  const unitCost = hundredths(row.unitCost, MAX_UNIT_COST, "Unit cost");
  // With the bounds above this product stays below Number.MAX_SAFE_INTEGER.
  return Math.round((quantity * unitCost) / 100);
}

export function lineTotal(
  row: Pick<BudgetRow, "quantity" | "unitCost">,
): number {
  return lineCents(row) / 100;
}

export function budgetTotal(rows: readonly BudgetRow[]): number {
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) {
    throw new RangeError(`A budget may contain at most ${MAX_ROWS} items.`);
  }
  return rows.reduce((sum, row) => sum + lineCents(row), 0) / 100;
}

function boundedText(value: string, maximum: number, field: string): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > maximum ||
    CONTROL_CHARACTERS.test(value)
  ) {
    throw new RangeError(
      `${field} must be non-empty text of at most ${maximum} characters without control characters.`,
    );
  }
  return value.trim();
}

/**
 * A real, locally generated XLSX for the design preview. SheetJS writes formulas
 * but does not evaluate them, so these bounded formulas also carry calculated
 * values for the read-only file viewer. Nothing is uploaded or persisted here.
 */
export function createBudgetWorkbook(
  rows: readonly BudgetRow[],
  locale: PreviewLocale,
  exportedAt: Date,
): {
  bytes: ArrayBuffer;
  filename: string;
  total: number;
  sheetNames: string[];
} {
  if (!Object.hasOwn(COPY, locale))
    throw new RangeError("Unsupported preview locale.");
  if (!(exportedAt instanceof Date) || !Number.isFinite(exportedAt.getTime())) {
    throw new RangeError("Export date must be a valid Date.");
  }
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > MAX_ROWS) {
    throw new RangeError(
      `A workbook must contain between 1 and ${MAX_ROWS} items.`,
    );
  }
  const ids = new Set<string>();
  const items = rows.map((row) => {
    const id = boundedText(row.id, 128, "Item id");
    if (ids.has(id)) throw new RangeError("Item ids must be unique.");
    ids.add(id);
    return { ...row, id, item: boundedText(row.item, 160, "Item") };
  });
  const total = budgetTotal(items);
  const copy = COPY[locale];
  const sheet = XLSX.utils.aoa_to_sheet([
    [copy.item, copy.quantity, copy.unitCost, copy.lineTotal],
    ...items.map((row) => [
      row.item,
      row.quantity,
      row.unitCost,
      lineTotal(row),
    ]),
    [copy.total, null, null, total],
  ]);

  for (const [index, row] of items.entries()) {
    const number = index + 2;
    // Explicit string cells prevent user-entered =, +, -, or @ text from
    // becoming a formula; keep the user's wording instead of adding apostrophes.
    sheet[`A${number}`] = { t: "s", v: row.item };
    sheet[`B${number}`].z = "0.##";
    sheet[`C${number}`].z = USD_FORMAT;
    sheet[`D${number}`] = {
      t: "n",
      f: `ROUND(B${number}*C${number},2)`,
      v: lineTotal(row),
      z: USD_FORMAT,
    };
  }
  const totalRow = items.length + 2;
  sheet[`D${totalRow}`] = {
    t: "n",
    f: `ROUND(SUM(D2:D${totalRow - 1}),2)`,
    v: total,
    z: USD_FORMAT,
  };
  sheet["!cols"] = [{ wch: 34 }, { wch: 12 }, { wch: 20 }, { wch: 22 }];
  sheet["!autofilter"] = { ref: `A1:D${totalRow - 1}` };

  const summary = XLSX.utils.aoa_to_sheet([
    [copy.title, null],
    [copy.currency, "USD"],
    [copy.items, items.length],
    [copy.total, total],
    [copy.exportedAt, exportedAt.toISOString()],
    [copy.note, copy.sample],
  ]);
  const quotedSheetName = `'${copy.budget.replaceAll("'", "''")}'`;
  summary.B4 = {
    t: "n",
    f: `ROUND(${quotedSheetName}!D${totalRow},2)`,
    v: total,
    z: USD_FORMAT,
  };
  summary["!cols"] = [{ wch: 24 }, { wch: 72 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, copy.budget);
  XLSX.utils.book_append_sheet(workbook, summary, copy.summary);
  workbook.Props = {
    Title: copy.title,
    Author: "Agent OS",
    Comments: copy.sample,
    CreatedDate: exportedAt,
  };
  return {
    bytes: XLSX.write(workbook, {
      bookType: "xlsx",
      type: "array",
      compression: true,
    }) as ArrayBuffer,
    filename: `project-budget-${exportedAt.toISOString().slice(0, 10)}.xlsx`,
    total,
    sheetNames: [copy.budget, copy.summary],
  };
}
