// Client-side row projection for database Tables: quick search, typed filters,
// and sorting applied over the loaded page (≤500 rows — the runtime's page
// cap), so the optimistic row cache stays the single source of truth. Rich
// server-side views (saved filters, group-by) are Phase 4; the SQL editor is
// the escape hatch until then.

import type { CollectionColumn } from "./types";

/** Anything with cells — kept structural so callers stay decoupled. */
type CellRow = { cells: Record<string, unknown> };

export type FilterOp =
  | "contains"
  | "equals"
  | "not_equals"
  | "gt"
  | "lt"
  | "checked"
  | "unchecked";

export type RowFilter = { field: string; op: FilterOp; value: string };

export type RowSort = { field: string; direction: "asc" | "desc" };

/** Which operators make sense for a field type (mirrors the grid's cell kinds). */
export function operatorsForType(type: string): FilterOp[] {
  switch (type) {
    case "number":
    case "date":
      return ["equals", "not_equals", "gt", "lt"];
    case "boolean":
      return ["checked", "unchecked"];
    default:
      // text / select / url — anything the grid renders as text.
      return ["contains", "equals", "not_equals"];
  }
}

/** An operator that compares nothing needs no value input. */
export function operatorNeedsValue(op: FilterOp): boolean {
  return op !== "checked" && op !== "unchecked";
}

function cellText(raw: unknown): string {
  return raw == null ? "" : String(raw);
}

/** NFKC + lowercase, the same fold as the runtime index's `normalizeForIndex`:
 * collapses full-width/half-width variants (`ＡＢＣ` → `abc`, `ｶﾀｶﾅ` →
 * `カタカナ`) so Japanese text matches regardless of the width it was typed in. */
function foldText(raw: unknown): string {
  return cellText(raw).normalize("NFKC").toLocaleLowerCase();
}

/** Coerce a cell + filter value pair for ordered comparison. Numbers compare
 * numerically; dates parse (falling back to string order for exotic formats);
 * everything else compares as lowercase text. */
function comparable(type: string, raw: unknown): number | string | null {
  if (raw == null || raw === "") return null;
  if (type === "number") {
    // NFKC first so full-width digits (１００) coerce like ASCII ones.
    const n = typeof raw === "number" ? raw : Number(cellText(raw).normalize("NFKC"));
    return Number.isFinite(n) ? n : null;
  }
  if (type === "date") {
    const normalized = cellText(raw).normalize("NFKC");
    const t = Date.parse(normalized);
    return Number.isNaN(t) ? normalized : t;
  }
  return foldText(raw);
}

function matchesFilter(row: CellRow, filter: RowFilter, type: string): boolean {
  const raw = row.cells[filter.field];
  if (filter.op === "checked") return Boolean(raw);
  if (filter.op === "unchecked") return !raw;

  const left = comparable(type, raw);
  const right = comparable(type, filter.value);
  switch (filter.op) {
    case "contains":
      return foldText(raw).includes(foldText(filter.value));
    case "equals":
      return left !== null && right !== null && left === right;
    case "not_equals":
      return !(left !== null && right !== null && left === right);
    case "gt":
      return left !== null && right !== null && left > right;
    case "lt":
      return left !== null && right !== null && left < right;
    default:
      return true;
  }
}

/** Apply every filter (AND semantics, like Supabase's table editor). Filters
 * on fields that no longer exist match nothing rather than everything. */
export function applyFilters<R extends CellRow>(
  rows: R[],
  fields: CollectionColumn[],
  filters: RowFilter[],
): R[] {
  if (filters.length === 0) return rows;
  const typeOf = new Map(fields.map((f) => [f.name, f.type || "text"]));
  return rows.filter((row) =>
    filters.every((filter) => {
      const type = typeOf.get(filter.field);
      return type !== undefined && matchesFilter(row, filter, type);
    }),
  );
}

/** Quick search across every cell of the row — case-insensitive and
 * width-insensitive (NFKC), so 全角/半角 input finds either form. */
export function matchesQuery(row: CellRow, query: string): boolean {
  const q = foldText(query).trim();
  if (!q) return true;
  return Object.values(row.cells).some((raw) => foldText(raw).includes(q));
}

/** Sort by one field, type-aware; empty cells always sort last. Returns a new
 * array — the input (the query cache's row array) is never mutated. */
export function sortRows<R extends CellRow>(rows: R[], fields: CollectionColumn[], sort: RowSort | null): R[] {
  if (!sort) return rows;
  const type = fields.find((f) => f.name === sort.field)?.type || "text";
  const dir = sort.direction === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => {
    const left = comparable(type, a.cells[sort.field]);
    const right = comparable(type, b.cells[sort.field]);
    if (left === null && right === null) return 0;
    if (left === null) return 1;
    if (right === null) return -1;
    if (typeof left === "number" && typeof right === "number") {
      return (left - right) * dir;
    }
    return String(left).localeCompare(String(right)) * dir;
  });
}
