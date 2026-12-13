import * as XLSX from "xlsx";
import { budgetLineCents, type BudgetSnapshot } from "../workbook-contract";

export function officeWorkbook(
  snapshot: BudgetSnapshot,
  mutate?: (book: XLSX.WorkBook) => void,
): Buffer {
  const sheet = XLSX.utils.aoa_to_sheet([
    ["Item", "Quantity", "Unit cost (USD)", "Amount (USD)"],
    ...snapshot.rows.map((row) => [
      row.item,
      row.quantity,
      row.unitCost,
      budgetLineCents(row) / 100,
    ]),
  ]);
  snapshot.rows.forEach((row, index) => {
    sheet[`D${index + 2}`].f = `ROUND(B${index + 2}*C${index + 2},2)`;
  });
  const summary = XLSX.utils.aoa_to_sheet([
    ["Budget summary"],
    [
      "Total USD",
      snapshot.rows.reduce((sum, row) => sum + budgetLineCents(row), 0) / 100,
    ],
  ]);
  summary.B2.f = `SUM(Budget!D2:D${snapshot.rows.length + 1})`;
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "Budget");
  XLSX.utils.book_append_sheet(book, summary, "Summary");
  mutate?.(book);
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" });
}
