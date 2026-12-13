"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { ChevronLeft, ChevronRight, MoreHorizontal, Pencil, Trash2 } from "lucide-react";

import { ProjectFindBar, useProjectFind } from "./project-find";
import { SearchHighlight } from "./search-highlight";
import { searchTextMatches } from "@/lib/projects/search-text";
import { TablesIcon } from "@/components/icons/emblems";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/lib/i18n";

import { useAnchorDiscussionDock } from "./anchor-discussion-dock";
import { LoadErrorPane } from "./load-error";
import {
  DB_ROWS_PAGE_SIZE,
  useAddDbRow,
  useDbRows,
  useDbTable,
  useDeleteDbRows,
  useDeleteDbTable,
  useEditDbRow,
  useUpdateDbTable,
} from "./project-hooks";
import { PROJECT_VIEW_POLL_MS } from "./project-live-refresh";
import { ProjectRowPanel } from "./project-row-panel";
import { DeleteTableDialog } from "./project-tables-overview";
import { ProjectTableToolbar } from "./project-table-toolbar";
import { TableTitle } from "./table-title";
import { applyFilters, matchesQuery, sortRows, type RowFilter, type RowSort } from "./table-row-filters";
import type { CollectionColumn } from "./types";

// Same canvas grid as legacy collections — client-only dynamic import.
const ProjectTableGrid = dynamic(
  () => import("./project-table-grid").then((m) => m.ProjectTableGrid),
  { ssr: false, loading: () => <Skeleton className="h-48 w-full rounded-xl" /> },
);

/**
 * A SQLite-backed database Table (the structured-data pillar): Airtable-style
 * grid over real records — instant row CRUD, in-place field management, row
 * selection + delete. Rendered standalone (tree/tab) and inline in a page
 * (`[label](table:<id>)` embeds) via `embedded`.
 */
export function ProjectDbTableView({
  projectId,
  tableId,
  canWrite,
  embedded = false,
  onDeleted,
}: {
  projectId: string;
  tableId: string;
  canWrite: boolean;
  embedded?: boolean;
  /** Enables the "Delete table" menu (standalone view only) — called after the
   * table is gone so the shell can leave the dead URL. */
  onDeleted?: () => void;
}): React.ReactElement {
  const t = useT();
  const [page, setPage] = React.useState(0);
  const find = useProjectFind();
  const findQuery = embedded ? "" : find.query;
  const targetRow = embedded ? null : find.rowId;
  const [seek, setSeek] = React.useState(true);
  const [matchIndex, setMatchIndex] = React.useState(0);
  // The grid re-reads itself every half minute (and at once when an agent
  // replies in this table's discussion), so rows an agent adds show up
  // without a reload — the same clock the embed feeds already run on.
  const { table, loading: tableLoading, error: tableError, retry: retryTable } = useDbTable(
    projectId,
    tableId,
    { pollMs: PROJECT_VIEW_POLL_MS },
  );
  const { rows, loading: rowsLoading, error: rowsError, retry: retryRows, offset, targetFound } = useDbRows(
    projectId,
    tableId,
    { page, anchor: seek ? targetRow : null, pollMs: PROJECT_VIEW_POLL_MS },
  );
  React.useEffect(() => {
    // Clearing the highlight should keep the reader on the page we just found.
    if (seek && targetRow && !rowsLoading) setPage(Math.floor(offset / DB_ROWS_PAGE_SIZE));
  }, [seek, targetRow, rowsLoading, offset]);
  const { updateDbTable, updating } = useUpdateDbTable(projectId, tableId);
  const { addRow } = useAddDbRow(projectId, tableId);
  const { editCell } = useEditDbRow(projectId, tableId);
  const { deleteRows } = useDeleteDbRows(projectId, tableId);
  const { deleteDbTable, deleting } = useDeleteDbTable(projectId);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  // "Rename table" from the header menu: the item arms it, the menu's close
  // completion fires it (see the DropdownMenu below).
  const [renaming, setRenaming] = React.useState(false);
  const renameArmed = React.useRef(false);

  // Filter/sort/search are a render-time projection over the loaded page (the
  // cache stays whole rows in server order), so optimistic cell edits keep
  // applying even to rows the current view hides.
  const [query, setQuery] = React.useState("");
  const [filters, setFilters] = React.useState<RowFilter[]>([]);
  React.useEffect(() => {
    setMatchIndex(0);
    if (targetRow) { setSeek(true); setQuery(""); setFilters([]); }
  }, [tableId, targetRow, findQuery]);
  const [sort, setSort] = React.useState<RowSort | null>(null);
  const [openRowId, setOpenRowId] = React.useState<string | null>(null);
  // The table's own discussion channel (docs/plans/artifact-discussion.md): the
  // sidebar starts open and can detach for wide grids.
  // Embedded tables skip it — the containing page owns the discussion entry.
  const { entry: discussionEntry, window: discussionWindow } = useAnchorDiscussionDock({
    projectId,
    entry: { sidebar: true },
    anchor: embedded ? null : { kind: "table", ref: tableId, label: table?.title ?? null },
    hidden: tableLoading || rowsLoading,
  });

  const fields = React.useMemo<CollectionColumn[]>(() => table?.fields ?? [], [table]);
  const visibleRows = React.useMemo(() => {
    const filtered = applyFilters(rows, fields, filters).filter((row) => matchesQuery(row, query));
    return sortRows(filtered, fields, sort);
  }, [rows, fields, filters, query, sort]);
  const displayPage = Math.floor(offset / DB_ROWS_PAGE_SIZE);
  const findMatches = React.useMemo(() => visibleRows.flatMap((row, r) => fields.flatMap((field, c) => {
    const text = String(row.cells[field.name] ?? "");
    return findQuery && searchTextMatches(text, findQuery).length ? [{ row: r, col: c, text, field: field.name, id: row.id }] : [];
  })), [visibleRows, fields, findQuery]);
  const targetMatch = findMatches.findIndex((match) => match.id === targetRow);
  const activeMatchIndex = (Math.max(0, targetMatch) + matchIndex) % Math.max(1, findMatches.length);
  const activeMatch = findMatches[activeMatchIndex];
  const focusCell = activeMatch ? { col: activeMatch.col, row: activeMatch.row } : targetRow && visibleRows.some((row) => row.id === targetRow) ? { col: 0, row: visibleRows.findIndex((row) => row.id === targetRow) } : undefined;
  const hasMorePages = rows.length === DB_ROWS_PAGE_SIZE;
  const filtered = filters.length > 0 || query.trim() !== "";
  const appendRow = () => addRow({ cells: {} });
  // Mirrors the grid's docked "New field": a free numbered name, renamed later
  // through the header menu.
  const insertField = () => {
    let n = fields.length + 1;
    let name = t("Field {n}", { n });
    while (fields.some((f) => f.name === name)) {
      n += 1;
      name = t("Field {n}", { n });
    }
    void updateDbTable({ fields: [...fields, { name, type: "text" }] }).catch(() => undefined);
  };

  if (tableLoading || rowsLoading) {
    return (
      <div className="flex flex-col gap-2 p-6">
        <Skeleton className="h-8 w-full" />
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-7 w-full" />
        ))}
      </div>
    );
  }
  const error = tableError ?? rowsError;
  if (error) {
    return <LoadErrorPane message={error} onRetry={tableError ? retryTable : retryRows} />;
  }
  if (!table) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
        <span className="flex size-11 items-center justify-center rounded-xl border bg-muted/40">
          <TablesIcon className="size-5 text-muted-foreground" />
        </span>
        <p className="text-sm text-muted-foreground">{t("This table could not be found.")}</p>
      </div>
    );
  }

  const main = (
    <div className={embedded ? "flex flex-col gap-3" : "flex h-full min-w-0 flex-1 flex-col gap-3 p-4"}>
      {!embedded && <ProjectFindBar query={findQuery} total={findMatches.length || (searchTextMatches(table.title, findQuery).length ? 1 : 0)} active={findMatches.length ? activeMatchIndex + 1 : searchTextMatches(table.title, findQuery).length ? 1 : 0} onStep={(delta) => setMatchIndex((n) => (n + delta + findMatches.length) % Math.max(1, findMatches.length))} />}
      {targetRow && seek && (targetFound === false || (!rowsLoading && !rows.some((row) => row.id === targetRow))) && <p role="status" className="text-sm text-muted-foreground">{t("This row is no longer available in the loaded table.")}</p>}
      {activeMatch && <p className="line-clamp-2 text-xs leading-5 text-muted-foreground"><span className="mr-2 font-medium">{activeMatch.field}</span><SearchHighlight text={activeMatch.text} query={findQuery} /></p>}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <TableTitle
            title={table.title}
            findQuery={findQuery}
            editing={renaming}
            onSave={(next) => updateDbTable({ title: next })}
            onDone={() => setRenaming(false)}
          />
        </div>
        {canWrite && (
          <DropdownMenu
            // The rename input mounts only once the menu has finished closing
            // and handed focus back to its trigger: mounted any earlier, that
            // focus return would blur the fresh input and end the rename
            // before it began.
            onOpenChangeComplete={(open) => {
              if (open || !renameArmed.current) return;
              renameArmed.current = false;
              setRenaming(true);
            }}
          >
            <DropdownMenuTrigger
              className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              aria-label={t("Table actions")}
            >
              <MoreHorizontal className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onClick={() => {
                  renameArmed.current = true;
                }}
              >
                <Pencil className="size-4" />
                {t("Rename table")}
              </DropdownMenuItem>
              {onDeleted && (
                <DropdownMenuItem variant="destructive" onClick={() => setConfirmDelete(true)}>
                  <Trash2 className="size-4" />
                  {t("Delete table")}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {!embedded && discussionEntry}
      </div>

      {onDeleted && (
        <DeleteTableDialog
          table={table}
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          deleting={deleting}
          onDelete={() => {
            deleteDbTable(tableId)
              .then(() => {
                setConfirmDelete(false);
                onDeleted();
              })
              .catch(() => setConfirmDelete(false)); // the hook toasts + rolls back
          }}
        />
      )}

      {embedded && rows.length === 0 && fields.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("This table has no rows yet.")}</p>
      ) : (
        <>
          {fields.length > 0 && (
            <ProjectTableToolbar
              fields={fields}
              query={query}
              onQueryChange={setQuery}
              filters={filters}
              onFiltersChange={setFilters}
              sort={sort}
              onSortChange={setSort}
              onInsertRow={canWrite ? appendRow : undefined}
              onInsertField={canWrite ? insertField : undefined}
            />
          )}
          <ProjectTableGrid
            findQuery={findQuery}
            focusCell={focusCell}
            columns={fields}
            rows={visibleRows.map((row) => ({ key: row.id, cells: row.cells }))}
            canWrite={canWrite}
            updating={updating}
            fill={!embedded}
            emptyText={t("This table has no rows yet.")}
            onEditCell={(key, updates) => editCell({ rowId: key, updates })}
            onAppendRow={appendRow}
            onUpdateSchema={(input) =>
              updateDbTable({ fields: input.columns, renames: input.renames })
            }
            onDeleteRows={(keys) => deleteRows(keys)}
            onOpenRow={setOpenRowId}
          />
          <ProjectRowPanel
            projectId={projectId}
            fields={fields}
            rows={visibleRows}
            rowId={openRowId}
            canWrite={canWrite}
            onClose={() => setOpenRowId(null)}
            onNavigate={setOpenRowId}
            onEditCell={(rowId, updates) => editCell({ rowId, updates })}
            onDeleteRow={(rowId) => deleteRows([rowId])}
            onAddOption={
              canWrite
                ? (field, option) => {
                    void updateDbTable({
                      fields: fields.map((f) =>
                        f.name === field.name
                          ? { ...f, options: [...(f.options ?? []), option] }
                          : f,
                      ),
                    }).catch(() => undefined);
                  }
                : undefined
            }
          />
          {/* Supabase-style status bar: pager on the left, record count on the
              right. Embeds only show it once there is something to page. */}
          {(!embedded || page > 0 || hasMorePages) && (
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <div className="flex items-center gap-1">
                <Button
                  size="icon"
                  variant="outline"
                  className="size-6"
                  disabled={displayPage === 0}
                  onClick={() => { setSeek(false); setPage(Math.max(0, displayPage - 1)); setMatchIndex(0); }}
                  aria-label={t("Previous")}
                >
                  <ChevronLeft className="size-3.5" />
                </Button>
                <span className="px-1 tabular-nums">{t("Page {n}", { n: displayPage + 1 })}</span>
                <Button
                  size="icon"
                  variant="outline"
                  className="size-6"
                  disabled={!hasMorePages}
                  onClick={() => { setSeek(false); setPage(displayPage + 1); setMatchIndex(0); }}
                  aria-label={t("Next")}
                >
                  <ChevronRight className="size-3.5" />
                </Button>
              </div>
              <span className="tabular-nums">
                {filtered
                  ? t("{visible} of {total} rows", {
                      visible: visibleRows.length,
                      total: rows.length,
                    })
                  : hasMorePages
                    ? t("{count}+ records", { count: (page + 1) * DB_ROWS_PAGE_SIZE })
                    : t("{count} records", { count: page * DB_ROWS_PAGE_SIZE + rows.length })}
              </span>
            </div>
          )}
        </>
      )}
    </div>
  );

  if (embedded) return main;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1">{main}</div>
      {discussionWindow}
    </div>
  );
}
