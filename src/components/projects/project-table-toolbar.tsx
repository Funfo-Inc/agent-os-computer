"use client";

import * as React from "react";
import {
  ArrowDownNarrowWide,
  ArrowUpDown,
  ArrowUpNarrowWide,
  ListFilter,
  Plus,
  Search,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

import {
  operatorNeedsValue,
  operatorsForType,
  type FilterOp,
  type RowFilter,
  type RowSort,
} from "./table-row-filters";
import type { CollectionColumn } from "./types";

function operatorLabel(t: (key: string) => string, op: FilterOp): string {
  switch (op) {
    case "contains":
      return t("contains");
    case "equals":
      return "=";
    case "not_equals":
      return "≠";
    case "gt":
      return ">";
    case "lt":
      return "<";
    case "checked":
      return t("is checked");
    case "unchecked":
      return t("is not checked");
  }
}

const inputClass =
  "h-8 rounded-md border bg-transparent px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Count badge on the Sort/Filter buttons — mirrors Supabase's active-count pill. */
function CountBadge({ count }: { count: number }): React.ReactElement | null {
  if (count === 0) return null;
  return (
    <span className="flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground">
      {count}
    </span>
  );
}

/** Filter builder: field → operator (typed per field) → value, in a small
 * anchored panel (same hand-rolled popover pattern as the grid's header menu —
 * there is no popover primitive in `components/ui`). On a phone the panel
 * (and the sort chooser's) centers in the viewport instead of hanging off its
 * button: anchored under a button on the right half of a 390px toolbar, a
 * 16rem panel ran off the screen. */
function FilterBuilder({
  fields,
  onAdd,
  onClose,
}: {
  fields: CollectionColumn[];
  onAdd: (filter: RowFilter) => void;
  onClose: () => void;
}): React.ReactElement {
  const t = useT();
  const [field, setField] = React.useState(fields[0]?.name ?? "");
  const selected = fields.find((f) => f.name === field);
  const ops = operatorsForType(selected?.type || "text");
  const [op, setOp] = React.useState<FilterOp>(ops[0] ?? "contains");
  const [value, setValue] = React.useState("");

  const activeOp = ops.includes(op) ? op : (ops[0] ?? "contains");
  const needsValue = operatorNeedsValue(activeOp);
  const canAdd = Boolean(field) && (!needsValue || value.trim() !== "");

  const add = () => {
    if (!canAdd) return;
    onAdd({ field, op: activeOp, value: needsValue ? value : "" });
    onClose();
  };

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div className="absolute left-0 top-full z-50 mt-1 flex w-64 flex-col gap-2 rounded-lg border bg-popover p-3 text-popover-foreground shadow-md max-md:fixed max-md:left-1/2 max-md:top-1/2 max-md:mt-0 max-md:w-[min(20rem,calc(100vw-2rem))] max-md:-translate-x-1/2 max-md:-translate-y-1/2">
        <select
          autoFocus
          value={field}
          onChange={(e) => setField(e.target.value)}
          aria-label={t("Field")}
          className={inputClass}
        >
          {fields.map((f) => (
            <option key={f.name} value={f.name}>
              {f.name}
            </option>
          ))}
        </select>
        <select
          value={activeOp}
          onChange={(e) => setOp(e.target.value as FilterOp)}
          aria-label={t("Condition")}
          className={inputClass}
        >
          {ops.map((o) => (
            <option key={o} value={o}>
              {operatorLabel(t, o)}
            </option>
          ))}
        </select>
        {needsValue && (
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") add();
              if (e.key === "Escape") onClose();
            }}
            placeholder={t("Value")}
            aria-label={t("Value")}
            className={inputClass}
          />
        )}
        <button
          type="button"
          onClick={add}
          disabled={!canAdd}
          className="agent-os-primary-button rounded-md px-2 py-1.5 text-sm font-medium transition-all disabled:opacity-50"
        >
          {t("Add filter")}
        </button>
      </div>
    </>
  );
}

/** Sort chooser: field + direction in an anchored panel, with a clear action. */
function SortBuilder({
  fields,
  sort,
  onSortChange,
  onClose,
}: {
  fields: CollectionColumn[];
  sort: RowSort | null;
  onSortChange: (sort: RowSort | null) => void;
  onClose: () => void;
}): React.ReactElement {
  const t = useT();
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div className="absolute left-0 top-full z-50 mt-1 flex w-64 flex-col gap-2 rounded-lg border bg-popover p-3 text-popover-foreground shadow-md max-md:fixed max-md:left-1/2 max-md:top-1/2 max-md:mt-0 max-md:w-[min(20rem,calc(100vw-2rem))] max-md:-translate-x-1/2 max-md:-translate-y-1/2">
        <select
          autoFocus
          value={sort?.field ?? ""}
          onChange={(e) => {
            const field = e.target.value;
            onSortChange(field ? { field, direction: sort?.direction ?? "asc" } : null);
          }}
          aria-label={t("Sort by")}
          className={inputClass}
        >
          <option value="">{t("Created order")}</option>
          {fields.map((f) => (
            <option key={f.name} value={f.name}>
              {f.name}
            </option>
          ))}
        </select>
        {sort && (
          <div className="flex items-center gap-1.5">
            {(["asc", "desc"] as const).map((direction) => (
              <button
                key={direction}
                type="button"
                onClick={() => onSortChange({ ...sort, direction })}
                className={cn(
                  "flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md border text-xs transition-colors",
                  sort.direction === direction
                    ? "border-primary bg-primary/10 font-medium text-foreground"
                    : "text-muted-foreground hover:bg-muted",
                )}
              >
                {direction === "asc" ? (
                  <ArrowUpNarrowWide className="size-3.5" />
                ) : (
                  <ArrowDownNarrowWide className="size-3.5" />
                )}
                {direction === "asc" ? t("Ascending") : t("Descending")}
              </button>
            ))}
          </div>
        )}
        {sort && (
          <button
            type="button"
            onClick={() => {
              onSortChange(null);
              onClose();
            }}
            className="rounded-md border px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {t("Clear sort")}
          </button>
        )}
      </div>
    </>
  );
}

/**
 * Supabase-style table toolbar: one wide field-aware filter input, Sort and
 * Filter buttons with active-count badges (choosers in anchored panels),
 * active filters as removable chips, and a primary Insert menu (row / field)
 * on the right. Purely presentational — the container owns the state and
 * projects the loaded rows.
 */
export function ProjectTableToolbar({
  fields,
  query,
  onQueryChange,
  filters,
  onFiltersChange,
  sort,
  onSortChange,
  onInsertRow,
  onInsertField,
}: {
  fields: CollectionColumn[];
  query: string;
  onQueryChange: (query: string) => void;
  filters: RowFilter[];
  onFiltersChange: (filters: RowFilter[]) => void;
  sort: RowSort | null;
  onSortChange: (sort: RowSort | null) => void;
  /** When provided, the primary Insert menu renders (write access). */
  onInsertRow?: () => void;
  onInsertField?: () => void;
}): React.ReactElement {
  const t = useT();
  const [filterOpen, setFilterOpen] = React.useState(false);
  const [sortOpen, setSortOpen] = React.useState(false);
  const canInsert = Boolean(onInsertRow || onInsertField);

  const placeholder = t("Filter by {fields}…", {
    fields: fields
      .slice(0, 3)
      .map((f) => f.name)
      .join(", "),
  });

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <div className="relative min-w-44 flex-1">
        <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <input
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          className={cn(inputClass, "w-full pl-7")}
        />
      </div>

      <div className="relative">
        <button
          type="button"
          onClick={() => setSortOpen((v) => !v)}
          disabled={fields.length === 0}
          className={cn(
            "flex h-8 items-center gap-1.5 rounded-md border px-2 text-sm transition-colors hover:bg-muted disabled:opacity-50",
            sort ? "text-foreground" : "text-muted-foreground",
          )}
        >
          <ArrowUpDown className="size-3.5" />
          {t("Sort")}
          <CountBadge count={sort ? 1 : 0} />
        </button>
        {sortOpen && (
          <SortBuilder
            fields={fields}
            sort={sort}
            onSortChange={onSortChange}
            onClose={() => setSortOpen(false)}
          />
        )}
      </div>

      <div className="relative">
        <button
          type="button"
          onClick={() => setFilterOpen((v) => !v)}
          disabled={fields.length === 0}
          className={cn(
            "flex h-8 items-center gap-1.5 rounded-md border px-2 text-sm transition-colors hover:bg-muted disabled:opacity-50",
            filters.length > 0 ? "text-foreground" : "text-muted-foreground",
          )}
        >
          <ListFilter className="size-3.5" />
          {t("Filter")}
          <CountBadge count={filters.length} />
        </button>
        {filterOpen && (
          <FilterBuilder
            fields={fields}
            onAdd={(filter) => onFiltersChange([...filters, filter])}
            onClose={() => setFilterOpen(false)}
          />
        )}
      </div>

      {filters.map((filter, index) => (
        <span
          key={`${filter.field}-${index}`}
          className="flex h-8 items-center gap-1 rounded-md border bg-muted/40 px-2 text-xs"
        >
          <span className="max-w-40 truncate">
            {filter.field} {operatorLabel(t, filter.op)}
            {operatorNeedsValue(filter.op) ? ` ${filter.value}` : ""}
          </span>
          <button
            type="button"
            onClick={() => onFiltersChange(filters.filter((_, i) => i !== index))}
            aria-label={t("Remove filter")}
            className="rounded p-0.5 text-muted-foreground hover:text-foreground"
          >
            <X className="size-3" />
          </button>
        </span>
      ))}

      {canInsert && (
        <div className="ml-auto">
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button size="sm" />}>
              <Plus className="size-4" />
              {t("Insert")}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {onInsertRow && (
                <DropdownMenuItem onClick={onInsertRow}>{t("Insert row")}</DropdownMenuItem>
              )}
              {onInsertField && (
                <DropdownMenuItem onClick={onInsertField}>{t("Insert field")}</DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </div>
  );
}
