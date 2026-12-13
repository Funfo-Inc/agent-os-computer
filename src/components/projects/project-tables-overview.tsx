"use client";

import * as React from "react";
import { MoreHorizontal, Trash2 } from "lucide-react";

import { TablesIcon } from "@/components/icons/emblems";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

import { LoadErrorPane } from "./load-error";
import { ProjectCreationMenu } from "./project-creation-menu";
import { DEFAULT_LIST_SORT, pageItems, sortListItems } from "./list-order";
import { AuthorLine, UpdatedLine, useActorResolver, useDateLabel } from "./project-authorship";
import { useDbTables, useDeleteDbTable } from "./project-hooks";
import { ListPager, ListSortMenu, useListControls } from "./project-list-controls";
import { ProjectSqlEditor } from "./project-sql-editor";
import { useProjectViewMode, ViewModeMenu } from "./project-view-mode";
import { fieldTypeLabel } from "./field-types";
import type { DbTable } from "./types";

/** Confirm-and-delete for a whole table — deleting drops every row, so this is
 * a real dialog, not a two-click chip. */
export function DeleteTableDialog({
  table,
  open,
  onOpenChange,
  onDelete,
  deleting,
}: {
  table: Pick<DbTable, "id" | "title">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete: () => void;
  deleting: boolean;
}): React.ReactElement {
  const t = useT();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Delete {name}?", { name: table.title })}</DialogTitle>
        </DialogHeader>
        <p className="px-5 py-3 text-sm text-muted-foreground">
          {t("This permanently deletes the table and all of its rows. Pages that embed it will show it as missing.")}
        </p>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
          <Button variant="destructive" onClick={onDelete} disabled={deleting}>
            {deleting ? t("Deleting…") : t("Delete table")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Supabase-style table browser: every database Table in the project with its
 * shape at a glance, as cards (grid) or rows (list), plus create/delete and
 * the SQL editor. Opening one lands in the grid editor. */
export function ProjectTablesOverview({
  projectId,
  canWrite,
  onOpenTable,
  onNewTable,
  agentAction,
}: {
  projectId: string;
  canWrite: boolean;
  onOpenTable: (tableId: string) => void;
  onNewTable: () => void;
  agentAction: React.ReactNode;
}): React.ReactElement {
  const t = useT();
  const { tables, loading, error, retry } = useDbTables(projectId);
  const { deleteDbTable, deleting } = useDeleteDbTable(projectId);
  const [confirmDelete, setConfirmDelete] = React.useState<DbTable | null>(null);
  const resolveActor = useActorResolver(projectId);
  const dateLabel = useDateLabel();

  // Grid/list ride on `?view=`; the SQL editor parks on the same param as
  // `?view=sql` (a `~sql` path could collide with a real table id).
  const { mode, raw, setView } = useProjectViewMode();
  const sql = raw === "sql";
  const { sort, setSort, page, setPage } = useListControls(DEFAULT_LIST_SORT);
  const ordered = React.useMemo(
    () =>
      sortListItems(
        tables,
        (table) => ({
          name: table.title,
          created_at: table.created_at,
          updated_at: table.updated_at,
        }),
        sort,
      ),
    [tables, sort],
  );
  const visible = pageItems(ordered, page);

  const newTableButton = (
    <div className="flex shrink-0 items-center gap-1.5">
      <ProjectCreationMenu onCreate={onNewTable} />
      {agentAction}
    </div>
  );

  const viewSwitcher = (
    <div className="ml-auto flex shrink-0 items-center gap-1.5">
      <ViewModeMenu
        withSql
        mode={sql ? "sql" : mode}
        onChange={(next) => setView(next === "grid" ? null : next)}
      />
    </div>
  );

  if (sql) {
    return (
      <div className="flex h-full flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">{t("SQL")}</h2>
            <p className="text-xs text-muted-foreground">
              {t("Query this project's tables with read-only SQL.")}
            </p>
          </div>
          {viewSwitcher}
          {canWrite && newTableButton}
        </div>
        <ProjectSqlEditor projectId={projectId} />
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex flex-col gap-4 p-4">
        <Skeleton className="h-8 w-48" />
        <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-36 w-full rounded-xl" />
          ))}
        </div>
      </div>
    );
  }
  if (error) {
    return <LoadErrorPane message={error} onRetry={retry} />;
  }

  if (tables.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
        <span className="flex size-11 items-center justify-center rounded-xl border bg-muted/40">
          <TablesIcon className="size-5 text-muted-foreground" />
        </span>
        <p className="max-w-sm text-sm text-muted-foreground">
          {t("Tables hold structured data — typed fields and rows — that you and your agents edit together.")}
        </p>
        {canWrite && newTableButton}
      </div>
    );
  }

  const shape = (table: DbTable) =>
    t("{fields} fields · {rows} rows", {
      fields: table.fields.length,
      rows: table.row_count ?? 0,
    });

  /** The first few columns, typed — a table's shape is what distinguishes it
   * from the other tables, and a count alone doesn't show it. Capped so a wide
   * table doesn't turn its card into a schema dump. */
  const fieldPreview = (table: DbTable) => {
    const shown = table.fields.slice(0, 4);
    const rest = table.fields.length - shown.length;
    return (
      <span className="flex flex-wrap gap-1">
        {shown.map((field) => (
          <span
            key={field.name}
            className="inline-flex max-w-full items-center gap-1 rounded-md border bg-muted/40 px-1.5 py-0.5 text-[10px] leading-4"
            title={`${field.name} · ${fieldTypeLabel(t, field.type)}`}
          >
            <span className="truncate font-medium">{field.name}</span>
            <span className="shrink-0 text-muted-foreground">{fieldTypeLabel(t, field.type)}</span>
          </span>
        ))}
        {rest > 0 && (
          <span className="inline-flex items-center rounded-md px-1 py-0.5 text-[10px] leading-4 text-muted-foreground">
            {t("+{count} more", { count: rest })}
          </span>
        )}
      </span>
    );
  };

  const tableMenu = (table: DbTable, className?: string) => (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
          className,
        )}
        aria-label={t("Table actions")}
      >
        <MoreHorizontal className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem variant="destructive" onClick={() => setConfirmDelete(table)}>
          <Trash2 className="size-4" />
          {t("Delete table")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div className="@container flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">{t("Tables")}</h2>
          <p className="text-xs text-muted-foreground">{t("{count} tables", { count: tables.length })}</p>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <ListSortMenu sort={sort} onChange={setSort} />
          {viewSwitcher}
          {canWrite && newTableButton}
        </div>
      </div>

      {mode === "grid" ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3">
          {visible.map((table) => (
            <div
              key={table.id}
              className={cn(
                "group relative flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-xs",
                "transition-all duration-200 hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-md",
              )}
            >
              <button
                type="button"
                onClick={() => onOpenTable(table.id)}
                aria-label={table.title}
                className="absolute inset-0 rounded-xl focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
              />
              <span className="pointer-events-none flex min-w-0 items-center gap-2.5">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted/40">
                  <TablesIcon className="size-4 text-muted-foreground" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{table.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{shape(table)}</span>
                </span>
              </span>
              <span className="pointer-events-none min-w-0">{fieldPreview(table)}</span>
              <AuthorLine
                content={table}
                resolve={resolveActor}
                dateLabel={dateLabel}
                updatedAt={table.updated_at}
                className="pointer-events-none mt-auto border-t pt-2.5"
              />
              {canWrite && tableMenu(table, "absolute top-2 right-2")}
            </div>
          ))}
        </div>
      ) : (
        <div className="divide-y rounded-xl border shadow-xs">
          {visible.map((table) => (
            <div key={table.id} className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-muted/40">
              <button
                type="button"
                onClick={() => onOpenTable(table.id)}
                className="flex min-w-0 flex-1 items-center gap-3 text-left"
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-muted/40">
                  <TablesIcon className="size-4 text-muted-foreground" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{table.title}</span>
                  <span className="block text-xs text-muted-foreground">{shape(table)}</span>
                </span>
              </button>
              <AuthorLine
                content={table}
                resolve={resolveActor}
                dateLabel={dateLabel}
                updatedAt={table.updated_at}
                className="hidden shrink-0 @md:flex"
              />
              <UpdatedLine
                updatedAt={table.updated_at}
                createdAt={table.created_at}
                dateLabel={dateLabel}
                className="hidden @2xl:block"
              />
              {canWrite && tableMenu(table)}
            </div>
          ))}
        </div>
      )}

      <ListPager page={page} total={ordered.length} onPage={setPage} />

      {confirmDelete && (
        <DeleteTableDialog
          table={confirmDelete}
          open
          onOpenChange={(open) => {
            if (!open) setConfirmDelete(null);
          }}
          deleting={deleting}
          onDelete={() => {
            deleteDbTable(confirmDelete.id)
              .catch(() => undefined) // the hook already toasts + rolls back
              .finally(() => setConfirmDelete(null));
          }}
        />
      )}
    </div>
  );
}
