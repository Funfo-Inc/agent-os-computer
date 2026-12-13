"use client";

import * as React from "react";
import {
  GridCellKind,
  drawTextCell,
  type CustomCell,
  type CustomRenderer,
  type GridCell,
  type ProvideEditorComponent,
} from "@glideapps/glide-data-grid";
import { Check } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * Custom glide cell for `select`-typed fields: renders like a text cell but
 * edits through an option picker instead of the free-text overlay. Values are
 * strict — the picker (and paste) only accept the field's options; adding
 * options stays in the header menu and the row panel.
 */

export type SelectCellData = {
  readonly kind: "select-cell";
  readonly value: string;
  readonly options: readonly string[];
};

export type SelectCell = CustomCell<SelectCellData>;

export function isSelectCell(cell: GridCell): cell is SelectCell {
  return (
    cell.kind === GridCellKind.Custom &&
    (cell.data as Partial<SelectCellData>).kind === "select-cell"
  );
}

const SelectCellEditor: ProvideEditorComponent<SelectCell> = ({
  value: cell,
  onFinishedEditing,
  target,
}) => {
  const { value, options } = cell.data;
  // A value that predates the current options still shows up (same rule as
  // the row panel), so it stays visible and re-selectable.
  const entries =
    value !== "" && !options.includes(value) ? [value, ...options] : [...options];
  const containerRef = React.useRef<HTMLDivElement>(null);

  const commit = (next: string) =>
    onFinishedEditing({ ...cell, copyData: next, data: { ...cell.data, value: next } });

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    e.stopPropagation();
    const buttons = Array.from(containerRef.current?.querySelectorAll("button") ?? []);
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const step = e.key === "ArrowDown" ? 1 : -1;
    buttons[(at + step + buttons.length) % buttons.length]?.focus();
  };

  const row = (key: string, label: string, next: string, active: boolean) => (
    <button
      key={key}
      type="button"
      autoFocus={active}
      onClick={() => commit(next)}
      className={cn(
        "flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors hover:bg-accent focus:bg-accent focus:outline-none",
        next === "" && "text-muted-foreground",
      )}
    >
      <Check className={cn("size-3.5 shrink-0", !active && "invisible")} />
      <span className="truncate">{label}</span>
    </button>
  );

  return (
    <div
      ref={containerRef}
      onKeyDown={onKeyDown}
      className="py-1"
      style={{ minWidth: Math.max(target.width, 148) }}
    >
      {row("clear", "—", "", value === "")}
      {entries.map((option) => row(`opt:${option}`, option, option, option === value))}
    </div>
  );
};

export const selectCellRenderer: CustomRenderer<SelectCell> = {
  kind: GridCellKind.Custom,
  isMatch: isSelectCell,
  draw: (args, cell) => drawTextCell(args, cell.data.value, cell.contentAlign),
  measure: (ctx, cell, theme) =>
    ctx.measureText(cell.data.value).width + theme.cellHorizontalPadding * 2,
  onPaste: (val, data) => {
    const value = val.trim();
    if (value !== "" && !data.options.includes(value)) return undefined;
    return value === data.value ? undefined : { ...data, value };
  },
  onDelete: (cell) => ({ ...cell, copyData: "", data: { ...cell.data, value: "" } }),
  provideEditor: () => ({
    editor: SelectCellEditor,
    disablePadding: true,
    deletedValue: (toDelete) => ({
      ...toDelete,
      copyData: "",
      data: { ...toDelete.data, value: "" },
    }),
  }),
};
