/**
 * The structured-data half of Projects: real database Tables, one SQLite file
 * per Project on the volume (`data/project-tables/<project-id>.db`).
 *
 * Files-per-row (the OKF collection model) is right for documents but wrong
 * for structured data — no types, whole-file LWW per cell edit, and bulk
 * operations that mean thousands of file writes. Tables fix that: rows are
 * records with instant CRUD, fields evolve without DDL (field defs are a JSON
 * column; row cells are a JSON object queryable via json_extract), and agents
 * get read-only SQL. Pages stay Markdown; a page references a Table with a
 * `[label](table:<id>)` link line.
 *
 * Two method families, mirroring the index store (store.ts):
 *  - **project-scoped core** (`*In`) — explicit project ids; used by the HTTP
 *    surface, which the control plane already membership-checked (§5).
 *  - **agent-scoped wrappers** — resolve the caller's member Projects from the
 *    runtime mirror and fail closed. Used by the agent tools.
 *
 * The DB lives OUTSIDE the OKF bundle (the bundle stays a portable directory
 * of Markdown); volume snapshots cover both. Exporting a Table as OKF files is
 * an explicit export operation, not the storage format.
 */

import { randomUUID } from "node:crypto";
import { access, mkdir, rm } from "node:fs/promises";
import { resolve } from "node:path";

import { createClient, LibsqlError, type Client } from "@libsql/client";

import {
  canWriteProject,
  ensureMembershipSchema,
  memberProjectIds,
} from "./membership.js";
import { getProjectIndexStore } from "./store.js";
import type { RowDocInput, TableDocInput } from "./tables-index.js";

export type TableField = {
  name: string;
  type: string;
  options?: string[];
  description?: string;
};

export type TableDef = {
  id: string;
  title: string;
  fields: TableField[];
  createdAt: string;
  updatedAt: string;
  /** Who created the Table — a person's email or an agent slug. Absent for
   * Tables made before creator stamping (§4.4). */
  createdBy?: string;
  createdByKind?: "user" | "agent";
  rowCount?: number;
  /** When the Table last changed in any way a reader would notice — schema or
   * rows, whichever is later. Present on the list response only, like
   * `rowCount`; `updatedAt` alone is the schema's own timestamp. */
  lastChangedAt?: string;
};

export type TableRow = {
  id: string;
  cells: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  /** Who added the row, and who last changed it — a person's email or an agent
   * slug (§4.4). Attribution only: the row keeps who touched it last, not a
   * history of what changed. Absent on rows written before the stamping. */
  createdBy?: string;
  createdByKind?: "user" | "agent";
  updatedBy?: string;
  updatedByKind?: "user" | "agent";
};

/** One Table change in a window (`activityIn`). `row_edited` is a row's LAST
 * edit — the only one a row remembers. */
export type TableChange = {
  change: "table_created" | "row_added" | "row_edited";
  tableId: string;
  tableTitle: string;
  /** Null for `table_created`. */
  rowId: string | null;
  at: string;
  actor: string | null;
  actorKind: "user" | "agent" | null;
  /** The row's cells as they are now; null for `table_created`. */
  cells: Record<string, unknown> | null;
};

/** Who is creating a Table — the same shape the index store's write path uses
 * (`WriteActor`), kept local so the two stores stay independent. */
export type TableActor = { actor: string; actorKind: "user" | "agent" };

const MAX_QUERY_ROWS = 200;
const MAX_ROWS_PAGE = 500;
/** The most rows one `addRowsIn` call writes. */
export const MAX_ROWS_PER_ADD = 2000;

function nowIso(): string {
  return new Date().toISOString();
}

function slugify(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function parseJsonObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "string") return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parseFields(value: unknown): TableField[] {
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (f): f is TableField => Boolean(f) && typeof f === "object" && typeof (f as TableField).name === "string",
    );
  } catch {
    return [];
  }
}

/** A `tables` row → `TableDef`, sharing the creator-column decoding between
 * the list and single-table reads. `row_count` is the list query's own. */
function tableDefFromRow(row: Record<string, unknown>): TableDef {
  const kind = row.created_by_kind == null ? null : String(row.created_by_kind);
  const def: TableDef = {
    id: String(row.id),
    title: String(row.title),
    fields: parseFields(row.fields),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
  if (row.created_by != null) def.createdBy = String(row.created_by);
  if (kind === "user" || kind === "agent") def.createdByKind = kind;
  return def;
}

/** Narrow a stored actor-kind string to the union, or drop it. */
function actorKind(value: unknown): "user" | "agent" | undefined {
  const kind = value == null ? null : String(value);
  return kind === "user" || kind === "agent" ? kind : undefined;
}

/** A `rows` row → `TableRow`, with whatever attribution it carries. */
function tableRowFromRecord(row: Record<string, unknown>): TableRow {
  const out: TableRow = {
    id: String(row.id),
    cells: parseJsonObject(row.cells),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
  if (row.created_by != null) out.createdBy = String(row.created_by);
  if (row.updated_by != null) out.updatedBy = String(row.updated_by);
  const created = actorKind(row.created_by_kind);
  const updated = actorKind(row.updated_by_kind);
  if (created) out.createdByKind = created;
  if (updated) out.updatedByKind = updated;
  return out;
}

/** Reject non-query prefixes and multiple statements; query_only enforces reads. */
function assertReadOnlySql(sql: string): void {
  const trimmed = sql.trim().replace(/;\s*$/, "");
  if (!/^(select|with)\b/i.test(trimmed)) throw new Error("only SELECT queries are allowed");
  if (trimmed.includes(";")) throw new Error("multiple statements are not allowed");
}

export class ProjectTablesStore {
  private readonly root: string;
  private readonly clients = new Map<string, Client>();
  private membershipDb: Client | null = null;
  private readonly ready = new Map<string, Promise<void>>();

  constructor(root: string) {
    this.root = root;
  }

  /** The membership mirror lives in the main runtime store (mastra.db). */
  private async membership(): Promise<Client> {
    if (!this.membershipDb) {
      this.membershipDb = createClient({ url: `file:${this.root}/data/mastra.db` });
      await ensureMembershipSchema(this.membershipDb);
    }
    return this.membershipDb;
  }

  /** Mirror a Table/row change into the project's search docs, best-effort:
   * the tables DB is the source of truth and a failed doc write is repaired by
   * the next reindex, so search maintenance never fails the data write. */
  private async mirrorToSearch(op: () => Promise<void>): Promise<void> {
    try {
      await op();
    } catch (err) {
      console.warn("[project-tables] search-index update failed:", err);
    }
  }

  private searchIndex() {
    return getProjectIndexStore(this.root);
  }

  private async db(projectId: string): Promise<Client> {
    const existing = this.clients.get(projectId);
    if (existing) {
      await this.ready.get(projectId);
      return existing;
    }
    // The client opens the file eagerly, so the directory must exist first.
    const dir = resolve(this.root, "data", "project-tables");
    await mkdir(dir, { recursive: true });
    const raced = this.clients.get(projectId);
    if (raced) {
      await this.ready.get(projectId);
      return raced;
    }
    const client = createClient({ url: `file:${dir}/${projectId}.db` });
    this.clients.set(projectId, client);
    const init = (async () => {
      await client.batch(
        [
          `CREATE TABLE IF NOT EXISTS tables (
             id TEXT PRIMARY KEY,
             title TEXT NOT NULL,
             fields TEXT NOT NULL,
             created_at TEXT NOT NULL,
             updated_at TEXT NOT NULL
           )`,
          `CREATE TABLE IF NOT EXISTS rows (
             id TEXT PRIMARY KEY,
             table_id TEXT NOT NULL,
             cells TEXT NOT NULL,
             body TEXT,
             created_at TEXT NOT NULL,
             updated_at TEXT NOT NULL
           )`,
          `CREATE INDEX IF NOT EXISTS rows_by_table ON rows(table_id, created_at)`,
        ],
        "write",
      );
      // Creator stamping (§4.4) arrived after the first Tables shipped, so the
      // columns are added rather than declared — `ADD COLUMN` throws on a DB
      // that already has them, which is the "already migrated" case.
      const added: [string, string][] = [
        ["tables", "created_by TEXT"],
        ["tables", "created_by_kind TEXT"],
        ["rows", "created_by TEXT"],
        ["rows", "created_by_kind TEXT"],
        ["rows", "updated_by TEXT"],
        ["rows", "updated_by_kind TEXT"],
      ];
      for (const [table, column] of added) {
        await client.execute(`ALTER TABLE ${table} ADD COLUMN ${column}`).catch(() => undefined);
      }
    })();
    this.ready.set(projectId, init);
    await init;
    return client;
  }

  // ---- project-scoped core (trusted callers: the HTTP surface) ----

  async listTablesIn(projectId: string): Promise<TableDef[]> {
    const db = await this.db(projectId);
    // `tables.updated_at` only moves when the *schema* does (title, fields), so
    // on its own it would tell a reader "3 months ago" about a Table whose rows
    // changed this morning. What a listing means by "last changed" is the later
    // of the two.
    const result = await db.execute(
      `SELECT t.id, t.title, t.fields, t.created_at, t.updated_at, t.created_by, t.created_by_kind,
              (SELECT COUNT(*) FROM rows r WHERE r.table_id = t.id) AS row_count,
              MAX(t.updated_at, COALESCE((SELECT MAX(r.updated_at) FROM rows r WHERE r.table_id = t.id),
                                         t.updated_at)) AS last_changed_at
         FROM tables t ORDER BY t.created_at`,
    );
    return result.rows.map((row) => ({
      ...tableDefFromRow(row),
      rowCount: Number(row.row_count ?? 0),
      lastChangedAt: String(row.last_changed_at ?? row.updated_at),
    }));
  }

  async getTableIn(projectId: string, tableId: string): Promise<TableDef | null> {
    const db = await this.db(projectId);
    const result = await db.execute({
      sql: `SELECT id, title, fields, created_at, updated_at, created_by, created_by_kind
              FROM tables WHERE id = ?`,
      args: [tableId],
    });
    const row = result.rows[0];
    return row ? tableDefFromRow(row) : null;
  }

  async createTableIn(
    projectId: string,
    input: { title: string; fields?: TableField[]; id?: string } & Partial<TableActor>,
  ): Promise<TableDef> {
    const title = input.title.trim();
    if (!title) throw new Error("table title required");
    const db = await this.db(projectId);
    if (input.id !== undefined && !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(input.id)) {
      throw new Error("invalid table id");
    }
    let id = input.id ?? (slugify(title) || `table-${Date.now().toString(36)}`);
    if (input.id === undefined) {
      const existing = await db.execute({ sql: `SELECT id FROM tables WHERE id = ?`, args: [id] });
      if (existing.rows.length > 0) id = `${id}-${Date.now().toString(36)}`;
    }
    const fields: TableField[] =
      input.fields && input.fields.length > 0 ? input.fields : [{ name: "name", type: "text" }];
    const at = nowIso();
    const actor = input.actor ?? null;
    const actorKind = actor ? (input.actorKind ?? "user") : null;
    const inserted = await db.execute({
      sql: `INSERT INTO tables (id, title, fields, created_at, updated_at, created_by, created_by_kind)
            VALUES (?, ?, ?, ?, ?, ?, ?)${input.id === undefined ? "" : " ON CONFLICT(id) DO NOTHING"}`,
      args: [id, title, JSON.stringify(fields), at, at, actor, actorKind],
    });
    // Caller-chosen IDs are create-only, including concurrent requests and
    // retries after an acknowledged write's response was lost. Never replace
    // a title, schema, or rows the member has since edited.
    if (input.id !== undefined && inserted.rowsAffected === 0) {
      const existing = await this.getTableIn(projectId, id);
      if (!existing) throw new Error("table disappeared during creation");
      return existing;
    }
    await this.mirrorToSearch(() =>
      this.searchIndex().indexDbTable(projectId, { id, title, fields, updatedAt: at }),
    );
    const def: TableDef = { id, title, fields, createdAt: at, updatedAt: at, rowCount: 0 };
    if (actor) def.createdBy = actor;
    if (actorKind) def.createdByKind = actorKind;
    return def;
  }

  /** Update title and/or field definitions. Renamed fields migrate every row's
   * cell key in one transaction — no orphaned data. */
  async updateTableIn(
    projectId: string,
    tableId: string,
    input: {
      title?: string;
      fields?: TableField[];
      renames?: { from: string; to: string }[];
    },
  ): Promise<TableDef> {
    const db = await this.db(projectId);
    const table = await this.getTableIn(projectId, tableId);
    if (!table) throw new Error(`table not found: ${tableId}`);
    const title = input.title?.trim() || table.title;
    const fields = input.fields ?? table.fields;
    const at = nowIso();
    await db.execute({
      sql: `UPDATE tables SET title = ?, fields = ?, updated_at = ? WHERE id = ?`,
      args: [title, JSON.stringify(fields), at, tableId],
    });
    const renames = (input.renames ?? []).filter((r) => r.from !== r.to && r.from && r.to);
    const migrated: RowDocInput[] = [];
    if (renames.length > 0) {
      const rowsResult = await db.execute({
        sql: `SELECT id, cells, body FROM rows WHERE table_id = ?`,
        args: [tableId],
      });
      const updates: { sql: string; args: (string | null)[] }[] = [];
      for (const row of rowsResult.rows) {
        const cells = parseJsonObject(row.cells);
        let changed = false;
        for (const { from, to } of renames) {
          if (from in cells) {
            cells[to] = cells[from];
            delete cells[from];
            changed = true;
          }
        }
        if (changed) {
          updates.push({
            sql: `UPDATE rows SET cells = ?, updated_at = ? WHERE id = ?`,
            args: [JSON.stringify(cells), at, String(row.id)],
          });
          migrated.push({
            id: String(row.id),
            cells,
            body: row.body == null ? null : String(row.body),
            updatedAt: at,
          });
        }
      }
      if (updates.length > 0) await db.batch(updates, "write");
    }
    const doc: TableDocInput = { id: tableId, title, fields, updatedAt: at };
    await this.mirrorToSearch(async () => {
      await this.searchIndex().indexDbTable(projectId, doc);
      await this.searchIndex().indexDbRows(projectId, doc, migrated);
    });
    return { ...table, title, fields, updatedAt: at };
  }

  async deleteTableIn(projectId: string, tableId: string): Promise<void> {
    const db = await this.db(projectId);
    await db.batch(
      [
        { sql: `DELETE FROM rows WHERE table_id = ?`, args: [tableId] },
        { sql: `DELETE FROM tables WHERE id = ?`, args: [tableId] },
      ],
      "write",
    );
    await this.mirrorToSearch(() => this.searchIndex().removeDbTable(projectId, tableId));
  }

  /**
   * Drop the whole Tables DB for one Project — part of project deletion. The
   * cached client must close before the files go: libsql keeps the handle open,
   * and unlinking under it leaves the deleted inode alive (and a later call
   * would resurrect the file from the stale handle). The search docs for these
   * tables are wiped by the index store's project delete, not here. Idempotent —
   * missing files are fine.
   */
  async deleteProjectIn(projectId: string): Promise<void> {
    const client = this.clients.get(projectId);
    if (client) {
      await this.ready.get(projectId)?.catch(() => undefined);
      this.clients.delete(projectId);
      this.ready.delete(projectId);
      client.close();
    }
    const dir = resolve(this.root, "data", "project-tables");
    // The main file plus SQLite's journal litter, whichever journaling mode
    // left it behind.
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      await rm(`${dir}/${projectId}.db${suffix}`, { force: true });
    }
  }

  /** Offset in the same stable ordering used by row pagination. Scoped to this table. */
  async rowOffsetIn(projectId: string, tableId: string, rowId: string): Promise<number | null> {
    const db = await this.db(projectId);
    const result = await db.execute({
      sql: `SELECT (SELECT COUNT(*) FROM rows r WHERE r.table_id = target.table_id
                    AND (r.created_at < target.created_at OR (r.created_at = target.created_at AND r.id < target.id))) AS offset
              FROM rows target WHERE target.table_id = ? AND target.id = ?`,
      args: [tableId, rowId],
    });
    return result.rows[0] ? Number(result.rows[0].offset) : null;
  }

  async getRowIn(projectId: string, tableId: string, id: string): Promise<TableRow | null> {
    const db = await this.db(projectId);
    const result = await db.execute({ sql: "SELECT * FROM rows WHERE table_id = ? AND id = ?", args: [tableId, id] });
    return result.rows[0] ? tableRowFromRecord(result.rows[0]) : null;
  }

  async listRowsIn(
    projectId: string,
    tableId: string,
    opts: { limit?: number; offset?: number } = {},
  ): Promise<TableRow[]> {
    const db = await this.db(projectId);
    const limit = Math.min(opts.limit && opts.limit > 0 ? opts.limit : MAX_ROWS_PAGE, MAX_ROWS_PAGE);
    const offset = opts.offset && opts.offset > 0 ? opts.offset : 0;
    const result = await db.execute({
      sql: `SELECT id, cells, created_at, updated_at, created_by, created_by_kind,
                   updated_by, updated_by_kind
              FROM rows WHERE table_id = ? ORDER BY created_at, id LIMIT ? OFFSET ?`,
      args: [tableId, limit, offset],
    });
    return result.rows.map((row) => tableRowFromRecord(row));
  }

  async addRowIn(
    projectId: string,
    tableId: string,
    input: { cells: Record<string, unknown>; body?: string; id?: string } & Partial<TableActor>,
  ): Promise<TableRow> {
    const db = await this.db(projectId);
    const table = await this.getTableIn(projectId, tableId);
    if (!table) throw new Error(`table not found: ${tableId}`);
    const id = input.id?.trim() || `r-${randomUUID().slice(0, 13)}`;
    const at = nowIso();
    // Whoever adds a row is also its last editor until someone else edits it.
    const actor = input.actor ?? null;
    const kind = actor ? (input.actorKind ?? "user") : null;
    await db.execute({
      sql: `INSERT INTO rows (id, table_id, cells, body, created_at, updated_at,
                              created_by, created_by_kind, updated_by, updated_by_kind)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        id,
        tableId,
        JSON.stringify(input.cells ?? {}),
        input.body ?? null,
        at,
        at,
        actor,
        kind,
        actor,
        kind,
      ],
    });
    await this.mirrorToSearch(() =>
      this.searchIndex().indexDbRows(projectId, table, [
        { id, cells: input.cells ?? {}, body: input.body ?? null, updatedAt: at },
      ]),
    );
    const row: TableRow = { id, cells: input.cells ?? {}, createdAt: at, updatedAt: at };
    if (actor && kind) {
      row.createdBy = actor;
      row.createdByKind = kind;
      row.updatedBy = actor;
      row.updatedByKind = kind;
    }
    return row;
  }

  /**
   * Add many rows in one write: one transaction and one search pass, where
   * `addRowIn` costs a call each (an agent filling 1,000 rows one at a time
   * took over an hour). All or nothing: a bad row, or a cell keyed by a name
   * the Table has no field for, fails the call before anything is written, so
   * a retry never doubles the rows that did go in. Rows keep the order given:
   * each gets its own millisecond, since rows are listed by `created_at, id`.
   */
  async addRowsIn(
    projectId: string,
    tableId: string,
    input: { rows: unknown[] } & Partial<TableActor>,
  ): Promise<{ table: TableDef; ids: string[] }> {
    if (input.rows.length === 0) throw new Error("rows is empty: pass at least one row");
    if (input.rows.length > MAX_ROWS_PER_ADD) {
      throw new Error(`${input.rows.length} rows is more than one call takes (${MAX_ROWS_PER_ADD}); split them`);
    }
    const db = await this.db(projectId);
    const table = await this.getTableIn(projectId, tableId);
    if (!table) throw new Error(`table not found: ${tableId}`);
    const known = new Set(table.fields.map((field) => field.name));
    const unknown = new Set<string>();
    const cellsList = input.rows.map((cells, index) => {
      if (!cells || typeof cells !== "object" || Array.isArray(cells)) {
        throw new Error(`row ${index + 1} is not an object of cells keyed by field name`);
      }
      for (const key of Object.keys(cells)) if (!known.has(key)) unknown.add(key);
      return cells as Record<string, unknown>;
    });
    if (unknown.size > 0) {
      throw new Error(
        `no field named ${[...unknown].map((name) => `"${name}"`).join(", ")} in this Table; its fields are ${table.fields
          .map((field) => `"${field.name}"`)
          .join(", ")}. Nothing was added.`,
      );
    }
    const actor = input.actor ?? null;
    const kind = actor ? (input.actorKind ?? "user") : null;
    const base = Date.now();
    const rows = cellsList.map((cells, index) => ({
      id: `r-${randomUUID().slice(0, 13)}`,
      cells,
      at: new Date(base + index).toISOString(),
    }));
    await db.batch(
      rows.map((row) => ({
        sql: `INSERT INTO rows (id, table_id, cells, body, created_at, updated_at,
                                created_by, created_by_kind, updated_by, updated_by_kind)
              VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
        args: [row.id, tableId, JSON.stringify(row.cells), row.at, row.at, actor, kind, actor, kind],
      })),
      "write",
    );
    await this.mirrorToSearch(() =>
      this.searchIndex().indexDbRows(
        projectId,
        table,
        rows.map((row) => ({ id: row.id, cells: row.cells, body: null, updatedAt: row.at })),
      ),
    );
    return { table, ids: rows.map((row) => row.id) };
  }

  /** Merge `cells` into the row (cell-level patch — no whole-record race). */
  async updateRowIn(
    projectId: string,
    tableId: string,
    rowId: string,
    input: { cells: Record<string, unknown> } & Partial<TableActor>,
  ): Promise<TableRow> {
    const db = await this.db(projectId);
    const result = await db.execute({
      sql: `SELECT id, cells, body, created_at, created_by, created_by_kind
              FROM rows WHERE table_id = ? AND id = ?`,
      args: [tableId, rowId],
    });
    const row = result.rows[0];
    if (!row) throw new Error(`row not found: ${rowId}`);
    const cells = { ...parseJsonObject(row.cells), ...input.cells };
    // A cell explicitly set to null clears the value.
    for (const [key, value] of Object.entries(cells)) {
      if (value === null) delete cells[key];
    }
    const at = nowIso();
    // The editor replaces `updated_by`; `created_by` is history and stays put.
    // An anonymous edit clears the previous editor rather than leaving their
    // name on someone else's change.
    const actor = input.actor ?? null;
    const kind = actor ? (input.actorKind ?? "user") : null;
    await db.execute({
      sql: `UPDATE rows SET cells = ?, updated_at = ?, updated_by = ?, updated_by_kind = ?
             WHERE table_id = ? AND id = ?`,
      args: [JSON.stringify(cells), at, actor, kind, tableId, rowId],
    });
    await this.mirrorToSearch(async () => {
      const table = await this.getTableIn(projectId, tableId);
      if (!table) return;
      await this.searchIndex().indexDbRows(projectId, table, [
        { id: rowId, cells, body: row.body == null ? null : String(row.body), updatedAt: at },
      ]);
    });
    return tableRowFromRecord({
      ...row,
      cells: JSON.stringify(cells),
      updated_at: at,
      updated_by: actor,
      updated_by_kind: kind,
    });
  }

  /**
   * Table changes inside a window, newest first: Tables created, rows added,
   * and rows whose last edit falls in it. That is all a row remembers — its
   * creator and its latest editor — so earlier edits in the window and deleted
   * rows cannot be reported. `more` is true when `limit` cut the list short.
   */
  async activityIn(
    projectId: string,
    opts: { since: Date; until: Date; limit: number },
  ): Promise<{ changes: TableChange[]; more: boolean }> {
    const db = await this.db(projectId);
    const since = opts.since.toISOString();
    const until = opts.until.toISOString();
    const result = await db.execute({
      sql: `SELECT change, table_id, title, row_id, at, actor, actor_kind, cells FROM (
              SELECT 'row_added' AS change, r.table_id, t.title, r.id AS row_id, r.created_at AS at,
                     r.created_by AS actor, r.created_by_kind AS actor_kind, r.cells
                FROM rows r JOIN tables t ON t.id = r.table_id
               WHERE r.created_at >= ? AND r.created_at <= ?
              UNION ALL
              SELECT 'row_edited', r.table_id, t.title, r.id, r.updated_at,
                     r.updated_by, r.updated_by_kind, r.cells
                FROM rows r JOIN tables t ON t.id = r.table_id
               WHERE r.updated_at > r.created_at AND r.updated_at >= ? AND r.updated_at <= ?
              UNION ALL
              SELECT 'table_created', t.id, t.title, NULL, t.created_at,
                     t.created_by, t.created_by_kind, NULL
                FROM tables t
               WHERE t.created_at >= ? AND t.created_at <= ?
            ) ORDER BY at DESC LIMIT ?`,
      args: [since, until, since, until, since, until, opts.limit + 1],
    });
    const changes = result.rows.slice(0, opts.limit).map((row): TableChange => ({
      change: String(row.change) as TableChange["change"],
      tableId: String(row.table_id),
      tableTitle: String(row.title),
      rowId: row.row_id == null ? null : String(row.row_id),
      at: String(row.at),
      actor: row.actor == null ? null : String(row.actor),
      actorKind: actorKind(row.actor_kind) ?? null,
      cells: row.cells == null ? null : parseJsonObject(row.cells),
    }));
    return { changes, more: result.rows.length > opts.limit };
  }

  async deleteRowIn(projectId: string, tableId: string, rowId: string): Promise<void> {
    const db = await this.db(projectId);
    await db.execute({
      sql: `DELETE FROM rows WHERE table_id = ? AND id = ?`,
      args: [tableId, rowId],
    });
    await this.mirrorToSearch(() => this.searchIndex().removeDbRow(projectId, tableId, rowId));
  }

  /** Rebuild every search doc for this project's tables — the repair path the
   * reindex route runs alongside the bundle re-walk. Skips opening (and thereby
   * creating) the tables DB when the project has none, but still clears any
   * stale docs from the index. */
  async reindexSearchIndex(projectId: string): Promise<{ tables: number; rows: number }> {
    const dumps: { table: TableDocInput; rows: RowDocInput[] }[] = [];
    const dbPath = resolve(this.root, "data", "project-tables", `${projectId}.db`);
    const hasDb = await access(dbPath).then(
      () => true,
      () => false,
    );
    if (hasDb) {
      const db = await this.db(projectId);
      for (const table of await this.listTablesIn(projectId)) {
        const rows: RowDocInput[] = [];
        for (let offset = 0; ; offset += MAX_ROWS_PAGE) {
          const page = await db.execute({
            sql: `SELECT id, cells, body, updated_at FROM rows
                   WHERE table_id = ? ORDER BY created_at, id LIMIT ? OFFSET ?`,
            args: [table.id, MAX_ROWS_PAGE, offset],
          });
          for (const row of page.rows) {
            rows.push({
              id: String(row.id),
              cells: parseJsonObject(row.cells),
              body: row.body == null ? null : String(row.body),
              updatedAt: String(row.updated_at),
            });
          }
          if (page.rows.length < MAX_ROWS_PAGE) break;
        }
        dumps.push({ table, rows });
      }
    }
    return this.searchIndex().reindexDbTables(projectId, dumps);
  }

  /** Read-only SELECT against one Project's tables DB. The schema an agent
   * sees: `tables(id, title, fields)` and `rows(id, table_id, cells, ...)`
   * with `cells` as JSON (json_extract-able). */
  async queryIn(
    projectId: string,
    sql: string,
    limit?: number,
  ): Promise<{ columns: string[]; rows: unknown[][] }> {
    assertReadOnlySql(sql);
    // Initialize the schema using the normal writer before opening the reader.
    await this.db(projectId);
    const cap = Math.min(limit && limit > 0 ? limit : MAX_QUERY_ROWS, MAX_QUERY_ROWS);
    // WITH can introduce INSERT/UPDATE/DELETE too. Enforce the boundary in the
    // database, on a dedicated connection: toggling the shared CRUD client's
    // query_only flag would race with legitimate row edits.
    const reader = createClient({
      url: `file:${resolve(this.root, "data", "project-tables", `${projectId}.db`)}`,
    });
    try {
      await reader.execute("PRAGMA query_only = ON");
      const result = await reader.execute(sql.trim().replace(/;\s*$/, ""));
      return {
        columns: result.columns,
        rows: result.rows.slice(0, cap).map((row) => result.columns.map((c) => row[c] ?? null)),
      };
    } catch (error) {
      if (error instanceof LibsqlError && error.code === "SQLITE_READONLY") {
        throw new Error("only SELECT queries are allowed");
      }
      throw error;
    } finally {
      reader.close();
    }
  }

  // ---- agent-scoped wrappers (membership-checked, fail closed) ----

  private async resolveProject(agentSlug: string, projectId?: string): Promise<string> {
    const db = await this.membership();
    const ids = await memberProjectIds(db, agentSlug);
    if (projectId) {
      if (!ids.includes(projectId)) throw new Error("not a member of that Project");
      return projectId;
    }
    const only = ids[0];
    if (ids.length === 1 && only) return only;
    if (ids.length === 0) throw new Error("you are not a member of any Project");
    throw new Error("you belong to multiple Projects — pass project_id");
  }

  private async requireWrite(agentSlug: string, projectId: string): Promise<void> {
    const db = await this.membership();
    if (!(await canWriteProject(db, agentSlug, projectId))) {
      throw new Error("you need the contributor role in this Project to change its Tables");
    }
  }

  async listTables(opts: { agentSlug: string; projectId?: string }): Promise<{ projectId: string; tables: TableDef[] }> {
    const projectId = await this.resolveProject(opts.agentSlug, opts.projectId);
    return { projectId, tables: await this.listTablesIn(projectId) };
  }

  async createTable(opts: {
    agentSlug: string;
    projectId?: string;
    title: string;
    fields?: TableField[];
  }): Promise<{ projectId: string; table: TableDef }> {
    const projectId = await this.resolveProject(opts.agentSlug, opts.projectId);
    await this.requireWrite(opts.agentSlug, projectId);
    // The caller is the agent itself, so it is also the Table's author.
    return {
      projectId,
      table: await this.createTableIn(projectId, {
        ...opts,
        actor: opts.agentSlug,
        actorKind: "agent",
      }),
    };
  }

  async listRows(opts: {
    agentSlug: string;
    projectId?: string;
    tableId: string;
    limit?: number;
    offset?: number;
  }): Promise<{ projectId: string; table: TableDef | null; rows: TableRow[] }> {
    const projectId = await this.resolveProject(opts.agentSlug, opts.projectId);
    return {
      projectId,
      table: await this.getTableIn(projectId, opts.tableId),
      rows: await this.listRowsIn(projectId, opts.tableId, opts),
    };
  }

  async addRow(opts: {
    agentSlug: string;
    projectId?: string;
    tableId: string;
    cells: Record<string, unknown>;
    body?: string;
  }): Promise<{ projectId: string; row: TableRow }> {
    const projectId = await this.resolveProject(opts.agentSlug, opts.projectId);
    await this.requireWrite(opts.agentSlug, projectId);
    return {
      projectId,
      row: await this.addRowIn(projectId, opts.tableId, {
        ...opts,
        actor: opts.agentSlug,
        actorKind: "agent",
      }),
    };
  }

  async addRows(opts: {
    agentSlug: string;
    projectId?: string;
    tableId: string;
    rows: unknown[];
  }): Promise<{ projectId: string; table: TableDef; ids: string[] }> {
    const projectId = await this.resolveProject(opts.agentSlug, opts.projectId);
    await this.requireWrite(opts.agentSlug, projectId);
    const { table, ids } = await this.addRowsIn(projectId, opts.tableId, {
      rows: opts.rows,
      actor: opts.agentSlug,
      actorKind: "agent",
    });
    return { projectId, table, ids };
  }

  async updateRow(opts: {
    agentSlug: string;
    projectId?: string;
    tableId: string;
    rowId: string;
    cells: Record<string, unknown>;
  }): Promise<{ projectId: string; row: TableRow }> {
    const projectId = await this.resolveProject(opts.agentSlug, opts.projectId);
    await this.requireWrite(opts.agentSlug, projectId);
    return {
      projectId,
      row: await this.updateRowIn(projectId, opts.tableId, opts.rowId, {
        ...opts,
        actor: opts.agentSlug,
        actorKind: "agent",
      }),
    };
  }

  async deleteRow(opts: {
    agentSlug: string;
    projectId?: string;
    tableId: string;
    rowId: string;
  }): Promise<{ projectId: string }> {
    const projectId = await this.resolveProject(opts.agentSlug, opts.projectId);
    await this.requireWrite(opts.agentSlug, projectId);
    await this.deleteRowIn(projectId, opts.tableId, opts.rowId);
    return { projectId };
  }

  async query(opts: {
    agentSlug: string;
    projectId?: string;
    sql: string;
    limit?: number;
  }): Promise<{ projectId: string; columns: string[]; rows: unknown[][] }> {
    const projectId = await this.resolveProject(opts.agentSlug, opts.projectId);
    return { projectId, ...(await this.queryIn(projectId, opts.sql, opts.limit)) };
  }
}

let singleton: ProjectTablesStore | null = null;
let singletonRoot: string | null = null;

export function getProjectTablesStore(root: string): ProjectTablesStore {
  if (!singleton || singletonRoot !== root) {
    singleton = new ProjectTablesStore(root);
    singletonRoot = root;
  }
  return singleton;
}
