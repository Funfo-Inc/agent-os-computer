"use client";

import "@glideapps/glide-data-grid/dist/index.css";

import * as React from "react";
import {
  CompactSelection,
  DataEditor,
  GridCellKind,
  type DataEditorRef,
  type EditableGridCell,
  type GridCell,
  type GridColumn,
  type GridSelection,
  type Item,
  type Theme,
} from "@glideapps/glide-data-grid";
import { ArrowLeft, ArrowRight, PanelRight, Plus, Trash2, X } from "lucide-react";

import { searchTextMatches } from "@/lib/projects/search-text";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

import { FIELD_TYPES, fieldTypeLabel } from "./field-types";
import { isSelectCell, selectCellRenderer, type SelectCell } from "./table-select-cell";
import type { CollectionColumn } from "./types";

/**
 * Airtable-style grid, purely presentational — the container supplies rows
 * and callbacks. Everything edits in place, no dialogs: cells via the
 * overlay editor, a trailing "+" row appends, a docked "New field" button adds
 * a column, header menus rename/retype/delete fields, and (when the source
 * supports it) selected rows delete via the floating chip. ⌘/Ctrl-click opens
 * a row's detail page where one exists.
 */

export type GridRowData = { key: string; cells: Record<string, unknown> };

/** Row/header heights, pinned (rather than relying on glide's defaults) so the
 * container's grow-with-content height math stays exact. */
const ROW_HEIGHT = 34;
const HEADER_HEIGHT = 36;

const CUSTOM_RENDERERS = [selectCellRenderer];

export type GridSchemaUpdate = {
  columns: CollectionColumn[];
  renames?: { from: string; to: string }[];
};

function useGlideTheme(): Partial<Theme> {
  const [theme, setTheme] = React.useState<Partial<Theme>>({});
  React.useEffect(() => {
    const compute = (): Partial<Theme> => {
      const cs = getComputedStyle(document.documentElement);
      // The design tokens are oklch() colors. Glide blends theme colors in JS
      // (selection overlays, hover tints) with a parser that only understands
      // hex/rgb — unparseable colors come out BLACK. Resolve every token to
      // rgb through a 1×1 canvas before handing it over.
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      const v = (name: string, fallback: string): string => {
        if (!ctx) return fallback;
        const raw = cs.getPropertyValue(name).trim();
        ctx.fillStyle = fallback;
        if (raw) ctx.fillStyle = raw; // an invalid value keeps the fallback
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillRect(0, 0, 1, 1);
        const d = ctx.getImageData(0, 0, 1, 1).data;
        return d[3] === 255
          ? `#${[d[0], d[1], d[2]].map((n) => n.toString(16).padStart(2, "0")).join("")}`
          : `rgba(${d[0]}, ${d[1]}, ${d[2]}, ${+(d[3] / 255).toFixed(3)})`;
      };
      return {
        bgCell: v("--card", "#ffffff"),
        bgHeader: v("--muted", "#f4f4f5"),
        bgHeaderHovered: v("--muted", "#ececef"),
        textDark: v("--foreground", "#111111"),
        textMedium: v("--muted-foreground", "#555555"),
        textLight: v("--muted-foreground", "#888888"),
        textHeader: v("--muted-foreground", "#555555"),
        borderColor: v("--border", "#e4e4e7"),
        accentColor: v("--primary", "#2563eb"),
        accentLight: v("--muted", "#eef2ff"),
      };
    };
    setTheme(compute());
    const observer = new MutationObserver(() => setTheme(compute()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return theme;
}

/** In-place field editor anchored under a column header (no dialog): rename,
 * type, description, select options (chips), reorder, and a two-click delete. */
function HeaderFieldMenu({
  column,
  columns,
  position,
  updating,
  onCommit,
  onClose,
}: {
  column: CollectionColumn;
  columns: CollectionColumn[];
  position: { x: number; y: number };
  updating: boolean;
  onCommit: (input: GridSchemaUpdate) => Promise<void>;
  onClose: () => void;
}): React.ReactElement {
  const t = useT();
  const [name, setName] = React.useState(column.name);
  const [description, setDescription] = React.useState(column.description ?? "");
  const [newOption, setNewOption] = React.useState("");
  const [armedDelete, setArmedDelete] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const index = columns.findIndex((c) => c.name === column.name);
  const patch = (updates: Partial<CollectionColumn>, renames?: { from: string; to: string }[]) => {
    const next = columns.map((c, i) => {
      if (i !== index) return c;
      const merged = { ...c, ...updates };
      if (merged.type !== "select" && !merged.options?.length) delete merged.options;
      if (!merged.description) delete merged.description;
      return merged;
    });
    return onCommit({ columns: next, renames });
  };

  const commitRename = () => {
    const to = name.trim();
    if (!to || to === column.name) {
      setName(column.name);
      return;
    }
    if (columns.some((c, i) => i !== index && c.name === to)) {
      setError(t("Field names must be unique."));
      return;
    }
    setError(null);
    // Optimistic — the header renames instantly; migration syncs behind it.
    patch({ name: to }, [{ from: column.name, to }]).catch(() => undefined);
    onClose();
  };

  const commitDescription = () => {
    const next = description.trim();
    if (next === (column.description ?? "")) return;
    patch({ description: next || undefined }).catch(() => undefined);
  };

  const options = column.options ?? [];
  const addOption = () => {
    const option = newOption.trim();
    setNewOption("");
    if (!option || options.includes(option)) return;
    patch({ options: [...options, option] }).catch(() => undefined);
  };
  const removeOption = (option: string) => {
    const next = options.filter((o) => o !== option);
    patch({ options: next.length ? next : undefined }).catch(() => undefined);
  };

  // Field order IS the columns array order — a reorder is just a swap commit.
  const move = (delta: -1 | 1) => {
    const target = index + delta;
    if (index < 0 || target < 0 || target >= columns.length) return;
    const next = [...columns];
    const tmp = next[index]!;
    next[index] = next[target]!;
    next[target] = tmp;
    onCommit({ columns: next }).catch(() => undefined);
  };

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div
        className="fixed z-50 flex w-64 flex-col gap-2 rounded-lg border bg-popover p-3 text-popover-foreground shadow-md"
        style={{
          left: Math.min(position.x, Math.max(8, window.innerWidth - 272)),
          top: position.y,
        }}
      >
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitRename();
            if (e.key === "Escape") onClose();
          }}
          disabled={updating}
          aria-label={t("Field name")}
          className="h-8 rounded-md border bg-transparent px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <select
          value={column.type || "text"}
          onChange={(e) => {
            setError(null);
            patch({ type: e.target.value }).catch(() => undefined);
          }}
          disabled={updating}
          className="h-8 rounded-md border bg-transparent px-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {(FIELD_TYPES as readonly string[]).includes(column.type || "text") ? null : (
            <option value={column.type}>{fieldTypeLabel(t, column.type)}</option>
          )}
          {FIELD_TYPES.map((type) => (
            <option key={type} value={type}>
              {fieldTypeLabel(t, type)}
            </option>
          ))}
        </select>
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onBlur={commitDescription}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitDescription();
          }}
          disabled={updating}
          placeholder={t("Description (optional)")}
          aria-label={t("Description (optional)")}
          className="h-8 rounded-md border bg-transparent px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        {column.type === "select" && (
          <div className="flex flex-col gap-1.5">
            {options.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {options.map((option) => (
                  <span
                    key={option}
                    className="flex items-center gap-1 rounded-md border bg-muted/40 px-1.5 py-0.5 text-xs"
                  >
                    <span className="max-w-36 truncate">{option}</span>
                    <button
                      type="button"
                      disabled={updating}
                      onClick={() => removeOption(option)}
                      aria-label={t("Remove {name}", { name: option })}
                      className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <input
              value={newOption}
              onChange={(e) => setNewOption(e.target.value)}
              onBlur={addOption}
              onKeyDown={(e) => {
                if (e.key === "Enter") addOption();
              }}
              disabled={updating}
              placeholder={t("Add option")}
              aria-label={t("Add option")}
              className="h-8 rounded-md border bg-transparent px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
        )}
        {error && <p className="text-xs text-destructive">{error}</p>}
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={updating || index <= 0}
            onClick={() => move(-1)}
            className="flex flex-1 items-center justify-center gap-1 rounded-md border px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
          >
            <ArrowLeft className="size-3.5" />
            {t("Move left")}
          </button>
          <button
            type="button"
            disabled={updating || index < 0 || index >= columns.length - 1}
            onClick={() => move(1)}
            className="flex flex-1 items-center justify-center gap-1 rounded-md border px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
          >
            {t("Move right")}
            <ArrowRight className="size-3.5" />
          </button>
        </div>
        <button
          type="button"
          disabled={updating}
          onClick={() => {
            if (!armedDelete) {
              setArmedDelete(true);
              return;
            }
            onCommit({ columns: columns.filter((_, i) => i !== index) }).catch(() => undefined);
            onClose();
          }}
          className={cn(
            "flex items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
            armedDelete
              ? "bg-destructive/10 font-medium text-destructive"
              : "text-muted-foreground hover:bg-muted hover:text-destructive",
          )}
        >
          <Trash2 className="size-4" />
          {armedDelete ? t("Click again to confirm") : t("Remove field")}
        </button>
      </div>
    </>
  );
}

export function ProjectTableGrid({
  columns: cols,
  rows,
  canWrite,
  updating,
  emptyText,
  onEditCell,
  onAppendRow,
  onUpdateSchema,
  onOpenRow,
  onDeleteRows,
  fill = false,
  findQuery = "",
  focusCell,
}: {
  columns: CollectionColumn[];
  rows: GridRowData[];
  canWrite: boolean;
  updating: boolean;
  emptyText: string;
  onEditCell: (key: string, updates: Record<string, unknown>) => void;
  onAppendRow: () => void;
  onUpdateSchema: (input: GridSchemaUpdate) => Promise<void>;
  /** ⌘/Ctrl-click (or the single-selection chip) opens the row's detail
   * side panel. */
  onOpenRow?: (key: string) => void;
  /** Enables row selection + the floating delete chip (database Tables). */
  onDeleteRows?: (keys: string[]) => void;
  /** Stretch to the parent flex column (standalone views use the viewport
   * height); off, the grid grows with its rows, capped at 70vh (embeds). */
  fill?: boolean;
  findQuery?: string;
  focusCell?: { col: number; row: number };
}): React.ReactElement {
  const t = useT();
  const theme = useGlideTheme();
  const gridRef = React.useRef<DataEditorRef>(null);
  const focusCol = focusCell?.col;
  const focusRow = focusCell?.row;
  const [reveal, setReveal] = React.useState(0);
  React.useEffect(() => {
    const scroll = () => setReveal((n) => n + 1);
    window.addEventListener("agent-os:reveal-search", scroll);
    return () => window.removeEventListener("agent-os:reveal-search", scroll);
  }, []);
  React.useEffect(() => {
    if (focusCol === undefined || focusRow === undefined) return;
    const frame = requestAnimationFrame(() => gridRef.current?.scrollTo(focusCol, focusRow, "both", 24, 48, { vAlign: "center" }));
    return () => cancelAnimationFrame(frame);
  }, [focusCol, focusRow, findQuery, reveal]);
  const [widths, setWidths] = React.useState<Record<string, number>>({});
  const [menu, setMenu] = React.useState<{ name: string; x: number; y: number } | null>(null);
  const [selection, setSelection] = React.useState<GridSelection>({
    columns: CompactSelection.empty(),
    rows: CompactSelection.empty(),
  });

  const gridColumns = React.useMemo<GridColumn[]>(
    () =>
      cols.map((c) => ({
        title: c.name,
        id: c.name,
        width: widths[c.name] ?? 180,
        hasMenu: canWrite,
      })),
    [cols, widths, canWrite],
  );

  const getCellContent = React.useCallback(
    ([c, r]: Item): GridCell => {
      const col = cols[c];
      const row = rows[r];
      const raw = col && row ? row.cells[col.name] : undefined;
      const text = raw == null ? "" : String(raw);
      if (col?.type === "number") {
        return {
          kind: GridCellKind.Number,
          data: typeof raw === "number" ? raw : undefined,
          displayData: text,
          allowOverlay: canWrite,
          readonly: !canWrite,
        };
      }
      // Booleans render as a checkbox that toggles in place (no overlay).
      if (col?.type === "boolean") {
        return {
          kind: GridCellKind.Boolean,
          data: raw == null ? undefined : Boolean(raw),
          allowOverlay: false,
          readonly: !canWrite,
        };
      }
      // URL-ish columns get the link renderer (hover underline + open).
      if (col?.type === "url" || col?.type === "uri" || col?.type === "link") {
        return {
          kind: GridCellKind.Uri,
          data: text,
          displayData: text,
          hoverEffect: true,
          allowOverlay: canWrite,
          readonly: !canWrite,
        };
      }
      // Select fields edit through the option picker, not the text overlay.
      if (col?.type === "select") {
        return {
          kind: GridCellKind.Custom,
          data: { kind: "select-cell", value: text, options: col.options ?? [] },
          copyData: text,
          allowOverlay: canWrite,
          readonly: !canWrite,
        } satisfies SelectCell;
      }
      return {
        kind: GridCellKind.Text,
        data: text,
        displayData: text,
        allowOverlay: canWrite,
        readonly: !canWrite,
      };
    },
    [cols, rows, canWrite],
  );

  const onCellEdited = React.useCallback(
    ([c, r]: Item, newValue: EditableGridCell) => {
      const col = cols[c];
      const row = rows[r];
      if (!col || !row) return;
      if (isSelectCell(newValue)) {
        // "" is the picker's clear row — store null, same as the row panel.
        onEditCell(row.key, {
          [col.name]: newValue.data.value === "" ? null : newValue.data.value,
        });
        return;
      }
      const value =
        newValue.kind === GridCellKind.Number
          ? (newValue.data ?? null)
          : newValue.kind === GridCellKind.Text
            ? newValue.data
            : newValue.kind === GridCellKind.Boolean
              ? Boolean(newValue.data)
              : newValue.kind === GridCellKind.Uri
                ? (newValue.data ?? "")
                : undefined;
      if (value === undefined) return;
      onEditCell(row.key, { [col.name]: value });
    },
    [cols, rows, onEditCell],
  );

  // "New field": create with a free numbered name, rename via the header menu.
  const addField = React.useCallback(() => {
    let n = cols.length + 1;
    let name = t("Field {n}", { n });
    while (cols.some((c) => c.name === name)) {
      n += 1;
      name = t("Field {n}", { n });
    }
    onUpdateSchema({ columns: [...cols, { name, type: "text" }] }).catch(() => undefined);
  }, [cols, t, onUpdateSchema]);

  const selectedKeys = React.useMemo(
    () =>
      selection.rows
        .toArray()
        .map((i) => rows[i]?.key)
        .filter((k): k is string => Boolean(k)),
    [selection, rows],
  );

  const menuColumn = menu ? cols.find((c) => c.name === menu.name) : undefined;

  if (cols.length === 0) {
    return <p className="p-4 text-sm text-muted-foreground">{emptyText}</p>;
  }

  // Two sizing modes. `fill` (standalone views): stretch to the space the
  // parent flex column allots — the full viewport height — and scroll
  // internally. Otherwise (page embeds): grow with the rows (plus the
  // trailing "New row" appender), capped at 70vh. Heights are pinned and
  // passed to the editor so the grow math can never drift from glide's
  // defaults; +2 covers the container's own border (border-box).
  const contentHeight =
    HEADER_HEIGHT + (rows.length + (canWrite ? 1 : 0)) * ROW_HEIGHT + 2;

  return (
    <div
      className={cn(
        "relative w-full overflow-hidden rounded-xl border shadow-xs",
        fill ? "min-h-80 min-w-0 flex-1" : "max-h-[70vh]",
      )}
      style={fill ? undefined : { height: Math.max(contentHeight, HEADER_HEIGHT + ROW_HEIGHT + 2) }}
    >
      <DataEditor
        ref={gridRef}
        highlightRegions={focusCell ? [{ range: { x: focusCell.col, y: focusCell.row, width: 1, height: 1 }, color: "#fb923c40", style: "solid" }] : undefined}
        drawCell={findQuery ? ((args, drawContent) => {
          const { cell, ctx, rect, theme } = args;
          if (cell.kind !== GridCellKind.Text && cell.kind !== GridCellKind.Uri && cell.kind !== GridCellKind.Number) { drawContent(); return; }
          const text = cell.displayData ?? String(cell.data ?? "");
          const matches = searchTextMatches(text, findQuery);
          if (!matches.length) { drawContent(); return; }
          ctx.save();
          ctx.beginPath(); ctx.rect(rect.x + theme.cellHorizontalPadding, rect.y, rect.width - theme.cellHorizontalPadding * 2, rect.height); ctx.clip();
          ctx.font = `${theme.baseFontStyle} ${theme.fontFamily}`;
          ctx.textBaseline = "middle";
          const x = rect.x + theme.cellHorizontalPadding;
          const y = rect.y + rect.height / 2;
          ctx.fillStyle = theme.textDark; ctx.fillText(text, x, y);
          for (const match of matches) {
            const left = ctx.measureText(text.slice(0, match.start)).width;
            const width = ctx.measureText(text.slice(match.start, match.end)).width;
            ctx.fillStyle = args.col === focusCol && args.row === focusRow ? "#fb923c" : "#fde68a";
            ctx.fillRect(x + left, y - 9, width, 18);
            ctx.fillStyle = "#1c1917"; ctx.fillText(text.slice(match.start, match.end), x + left, y);
          }
          ctx.restore();
        }) : undefined}
        // Without an explicit size the editor shrinks to the sum of its column
        // widths, leaving dead space between the grid and the container edge
        // (and the sticky "New field" button pinned short of it).
        width="100%"
        height="100%"
        rowHeight={ROW_HEIGHT}
        headerHeight={HEADER_HEIGHT}
        columns={gridColumns}
        rows={rows.length}
        getCellContent={getCellContent}
        customRenderers={CUSTOM_RENDERERS}
        onCellEdited={canWrite ? onCellEdited : undefined}
        onCellClicked={([, r], event) => {
          // Plain clicks select/edit like Airtable; ⌘/Ctrl-click opens the
          // row's detail page where the source has one.
          if (!onOpenRow || (!event.metaKey && !event.ctrlKey)) return;
          const row = rows[r];
          if (row) onOpenRow(row.key);
        }}
        onHeaderMenuClick={(c, bounds) => {
          const col = cols[c];
          if (col) setMenu({ name: col.name, x: bounds.x, y: bounds.y + bounds.height + 4 });
        }}
        onColumnResize={(column, newSize) => {
          const key = column.id ?? column.title;
          setWidths((prev) => ({ ...prev, [key]: newSize }));
        }}
        onRowAppended={
          canWrite
            ? () => {
                onAppendRow();
                return Promise.resolve("bottom" as const);
              }
            : undefined
        }
        // The hint is a single space, not "": glide only draws the appender's
        // "+" persistently when the hint is non-empty (it fades in on hover
        // otherwise), and a space paints nothing. So the row keeps its plus and
        // loses the label.
        trailingRowOptions={{ sticky: false, tint: true, hint: " " }}
        rightElement={
          canWrite ? (
            <button
              type="button"
              onClick={addField}
              disabled={updating}
              aria-label={t("New field")}
              title={t("New field")}
              // Solid bg + left shadow: the sticky button floats above the
              // header row, so it must fully cover whatever scrolls beneath.
              className="flex size-9 items-center justify-center border-b border-l bg-muted text-muted-foreground shadow-[-6px_0_8px_-6px_rgba(0,0,0,0.25)] transition-colors hover:text-foreground disabled:opacity-60"
            >
              <Plus className="size-4" />
            </button>
          ) : undefined
        }
        rightElementProps={{ sticky: true }}
        gridSelection={onDeleteRows ? selection : undefined}
        onGridSelectionChange={onDeleteRows ? setSelection : undefined}
        rowMarkers={onDeleteRows && canWrite ? "both" : "number"}
        rowSelect={onDeleteRows && canWrite ? "multi" : "none"}
        theme={theme}
        smoothScrollX
        smoothScrollY
      />
      {onDeleteRows && canWrite && selectedKeys.length > 0 && (
        <div className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5">
          {onOpenRow && selectedKeys.length === 1 && (
            <button
              type="button"
              onClick={() => {
                const key = selectedKeys[0];
                if (key) onOpenRow(key);
                setSelection({ columns: CompactSelection.empty(), rows: CompactSelection.empty() });
              }}
              className="flex items-center gap-1.5 rounded-full border bg-popover px-3 py-1.5 text-sm font-medium shadow-md transition-colors hover:bg-muted"
            >
              <PanelRight className="size-4" />
              {t("Open row")}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              onDeleteRows(selectedKeys);
              setSelection({ columns: CompactSelection.empty(), rows: CompactSelection.empty() });
            }}
            className="flex items-center gap-1.5 rounded-full border bg-popover px-3 py-1.5 text-sm font-medium text-destructive shadow-md transition-colors hover:bg-destructive/10"
          >
            <Trash2 className="size-4" />
            {t("Delete {count} rows", { count: selectedKeys.length })}
          </button>
        </div>
      )}
      {menu && menuColumn && (
        <HeaderFieldMenu
          key={menuColumn.name}
          column={menuColumn}
          columns={cols}
          position={menu}
          updating={updating}
          onCommit={onUpdateSchema}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}
