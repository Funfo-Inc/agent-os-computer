/**
 * Search-index documents for database Tables (tables.ts) — the lexical lane
 * only. Each Table and each of its rows becomes one FTS doc in the SAME
 * `knowledge_nodes` / `knowledge_fts` tables the bundle indexer fills, under a
 * virtual `~<tableId>[/<rowId>]` path — `~` cannot start a bundle-relative
 * file path, so the two doc families never collide (the UI uses the same
 * prefix to route a hit to the table view).
 *
 * Rows are deliberately NOT embedded (no `knowledge_chunks`): cells are short
 * structured values where field-weighted BM25 already wins, and embedding on
 * every cell edit would put a network call on the hottest write path. Like
 * the bundle index, these docs are derived and rebuildable — the tables DB is
 * the source of truth and `ProjectTablesStore.reindexSearchIndex` re-walks it
 * the way `indexBundle` re-walks the bundle.
 */

import type { InStatement } from "@libsql/client";

import type { TableField } from "./tables.js";
import { tokenize } from "./text.js";

/** Virtual-path prefix for db-table docs. Mirrored by `DB_TABLE_PATH_PREFIX`
 * in the control-plane tree/shell — keep the two in sync. */
export const DB_TABLE_DOC_PREFIX = "~";

export function tableDocPath(tableId: string): string {
  return `${DB_TABLE_DOC_PREFIX}${tableId}`;
}

export function rowDocPath(tableId: string, rowId: string): string {
  return `${tableDocPath(tableId)}/${rowId}`;
}

export type TableDocInput = {
  id: string;
  title: string;
  fields: TableField[];
  updatedAt?: string;
};

export type RowDocInput = {
  id: string;
  cells: Record<string, unknown>;
  body?: string | null;
  updatedAt?: string;
};

function cellText(value: unknown): string {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map((v) => cellText(v)).join(" ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** `key: value` lines — the same shape a page's frontmatter is indexed as, so
 * a cell match lands in the weight-6 frontmatter column. */
function cellLines(cells: Record<string, unknown>): string {
  return Object.entries(cells)
    .map(([key, value]) => `${key}: ${cellText(value)}`)
    .filter((line) => !line.endsWith(": "))
    .join("\n");
}

/** A row's display title: an explicit name/title cell, else the first field
 * (in definition order) holding a non-empty string, else the row id. */
function rowTitle(table: TableDocInput, row: RowDocInput): string {
  for (const key of ["name", "title"]) {
    const value = row.cells[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  for (const field of table.fields) {
    const value = row.cells[field.name];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return row.id;
}

function deleteDocStatements(projectId: string, path: string): InStatement[] {
  const args = [projectId, path];
  return [
    { sql: "DELETE FROM knowledge_fts WHERE project_id = ? AND path = ?", args },
    { sql: "DELETE FROM knowledge_nodes WHERE project_id = ? AND path = ?", args },
  ];
}

/** Upsert (delete + insert) the doc for the Table itself: its title carries
 * the weight-8 column so searching a table's name surfaces the table. */
export function tableDocStatements(projectId: string, table: TableDocInput): InStatement[] {
  const path = tableDocPath(table.id);
  const fieldsText = table.fields
    .map((f) => [f.name, ...(f.options ?? []), f.description ?? ""].join(" "))
    .join("\n");
  return [
    ...deleteDocStatements(projectId, path),
    {
      sql: `INSERT INTO knowledge_nodes (project_id, path, type, title, tags, frontmatter, hash, updated_at)
            VALUES (?, ?, 'Table', ?, '[]', ?, NULL, ?)`,
      args: [
        projectId,
        path,
        table.title,
        JSON.stringify({ fields: table.fields }),
        table.updatedAt ?? new Date().toISOString(),
      ],
    },
    {
      sql: `INSERT INTO knowledge_fts (project_id, path, title, tags, frontmatter, body)
            VALUES (?, ?, ?, '', ?, ?)`,
      args: [
        projectId,
        path,
        tokenize(table.title),
        tokenize(fieldsText),
        tokenize(`${path}\n${table.title}`),
      ],
    },
  ];
}

/** Upsert one row's doc: cells land in the weight-6 frontmatter column (an
 * `owner: alice` cell outranks a body mention), everything again in body. */
export function rowDocStatements(
  projectId: string,
  table: TableDocInput,
  row: RowDocInput,
): InStatement[] {
  const path = rowDocPath(table.id, row.id);
  const lines = cellLines(row.cells);
  return [
    ...deleteDocStatements(projectId, path),
    {
      sql: `INSERT INTO knowledge_nodes (project_id, path, type, title, tags, frontmatter, hash, updated_at)
            VALUES (?, ?, 'Row', ?, '[]', ?, NULL, ?)`,
      args: [
        projectId,
        path,
        rowTitle(table, row),
        JSON.stringify(row.cells),
        row.updatedAt ?? new Date().toISOString(),
      ],
    },
    {
      sql: `INSERT INTO knowledge_fts (project_id, path, title, tags, frontmatter, body)
            VALUES (?, ?, ?, '', ?, ?)`,
      args: [
        projectId,
        path,
        tokenize(rowTitle(table, row)),
        tokenize(lines),
        tokenize(`${path}\n${lines}\n${row.body ?? ""}`),
      ],
    },
  ];
}

export function removeRowDocStatements(
  projectId: string,
  tableId: string,
  rowId: string,
): InStatement[] {
  return deleteDocStatements(projectId, rowDocPath(tableId, rowId));
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/** Remove the Table doc and every row doc under it. */
export function removeTableDocStatements(projectId: string, tableId: string): InStatement[] {
  const rowsPattern = `${escapeLike(tableDocPath(tableId))}/%`;
  return [
    ...deleteDocStatements(projectId, tableDocPath(tableId)),
    {
      sql: `DELETE FROM knowledge_fts WHERE project_id = ? AND path LIKE ? ESCAPE '\\'`,
      args: [projectId, rowsPattern],
    },
    {
      sql: `DELETE FROM knowledge_nodes WHERE project_id = ? AND path LIKE ? ESCAPE '\\'`,
      args: [projectId, rowsPattern],
    },
  ];
}

/** Clear every db-table doc for a project — the rebuild's first step, the
 * mirror of the bundle indexer's delete pass (which leaves `~` docs alone). */
export function removeAllTableDocsStatements(projectId: string): InStatement[] {
  const args = [projectId, `${DB_TABLE_DOC_PREFIX}%`];
  return [
    { sql: "DELETE FROM knowledge_fts WHERE project_id = ? AND path LIKE ?", args },
    { sql: "DELETE FROM knowledge_nodes WHERE project_id = ? AND path LIKE ?", args },
  ];
}
