import { createTool } from "@mastra/core/tools";
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { resolveContainedWorkspacePath } from "./common.js";

export const DATA_TABLE_TOOL_ID = "data_table";

/**
 * A general, validated gateway to a persistent CSV "table" in the agent's
 * workspace volume. Any agent can use it for durable structured memory — a
 * payee master, a vendor list, a glossary — without free-hand CSV rewrites
 * (which silently drop or corrupt rows). It is deliberately domain-agnostic:
 * it knows nothing about banks. Callers that need domain validation pass an
 * optional `columns` spec (required columns + simple types); deeper, domain-
 * specific checks stay in the caller's own scripts.
 *
 * Operations:
 * - `list`   — read all rows (optionally capped by `limit`).
 * - `lookup` — return rows matching every field in `where` (trimmed,
 *              case-insensitive equality).
 * - `upsert` — add/update rows, deduped by `keyColumn`; a timestamped backup of
 *              the prior file is written before the table changes.
 */
export const dataTableTool = createTool({
  id: DATA_TABLE_TOOL_ID,
  description:
    "Maintain a persistent CSV table in your workspace as durable structured memory (e.g. a payee master, vendor list, or glossary) — instead of hand-editing a CSV, which risks dropping or corrupting rows. Operations: `list` reads all rows; `lookup` returns rows matching every field in `where`; `upsert` adds/updates rows deduped by `keyColumn` and writes a timestamped backup before changing the table. Pass an optional `columns` spec (required columns + string/number types) to reject malformed rows on write — invalid rows are reported in `rejected`, valid ones are still written. On first `upsert` you can seed the table from an existing file via `seedFromPath` (e.g. a skill's template). All paths are workspace-relative.",
  inputSchema: z.object({
    op: z.enum(["list", "lookup", "upsert"]).describe("The operation to perform."),
    path: z
      .string()
      .min(1)
      .describe("Workspace-relative path to the CSV table, e.g. `zengin/payee-master.csv`."),
    keyColumn: z
      .string()
      .optional()
      .describe("Column used to dedupe rows on `upsert` (required for upsert)."),
    rows: z
      .array(z.record(z.string(), z.union([z.string(), z.number()])))
      .optional()
      .describe("Rows to add/update on `upsert` (each an object of column → value)."),
    where: z
      .record(z.string(), z.union([z.string(), z.number()]))
      .optional()
      .describe("On `lookup`, return rows where every column equals the given value (case-insensitive)."),
    columns: z
      .array(
        z.object({
          name: z.string(),
          required: z.boolean().optional(),
          type: z.enum(["string", "number"]).optional(),
        }),
      )
      .optional()
      .describe("Optional column spec to validate `upsert` rows; malformed rows go to `rejected`."),
    seedFromPath: z
      .string()
      .optional()
      .describe("Workspace-relative file to copy into `path` if it does not exist yet (first-use template)."),
    limit: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("On `list`/`lookup`, cap the number of rows returned."),
  }),
  outputSchema: z.object({
    op: z.string(),
    path: z.string(),
    // Total rows in the table after the operation.
    row_count: z.number().int().nonnegative(),
    // Rows returned by `list`/`lookup`.
    rows: z.array(z.record(z.string(), z.string())).optional(),
    // `upsert`: how many rows were inserted/updated.
    upserted: z.number().int().nonnegative().optional(),
    // `upsert`: rows rejected by the `columns` spec, with a reason each.
    rejected: z
      .array(z.object({ row: z.record(z.string(), z.string()), reason: z.string() }))
      .optional(),
    // `upsert`: workspace-relative path of the pre-change backup, if any.
    backup_path: z.string().optional(),
  }),
  execute: async (input, context) => {
    const env = loadEnv();
    const agentRoot = join(env.root, "agents", resolveAgentSlug(context));
    const abs = resolveContainedWorkspacePath(agentRoot, input.path);

    if (input.op === "list" || input.op === "lookup") {
      const { rows } = await readTable(abs);
      let out = rows;
      if (input.op === "lookup") {
        const where = normalizeWhere(input.where);
        out = rows.filter((row) =>
          where.every(([col, val]) => (row[col] ?? "").trim().toLowerCase() === val),
        );
      }
      const limited = input.limit ? out.slice(0, input.limit) : out;
      return { op: input.op, path: input.path, row_count: rows.length, rows: limited };
    }

    // op === "upsert"
    if (!input.keyColumn) {
      throw new Error("data_table upsert requires `keyColumn`.");
    }
    if (!input.rows || input.rows.length === 0) {
      throw new Error("data_table upsert requires a non-empty `rows`.");
    }
    const keyColumn = input.keyColumn;

    // Seed from a template on first use, if requested and the table is absent.
    const exists = await fileExists(abs);
    if (!exists && input.seedFromPath) {
      const seedAbs = resolveContainedWorkspacePath(agentRoot, input.seedFromPath);
      if (await fileExists(seedAbs)) {
        await mkdir(dirname(abs), { recursive: true });
        await copyFile(seedAbs, abs);
      }
    }

    const { rows: existingRows, columns: existingCols } = (await fileExists(abs))
      ? await readTable(abs)
      : { rows: [] as Row[], columns: [] as string[] };

    // Validate incoming rows against the optional column spec.
    const rejected: { row: Row; reason: string }[] = [];
    const accepted: Row[] = [];
    for (const raw of input.rows) {
      const row = stringifyRow(raw);
      const reason = validateRow(row, input.columns);
      if (reason) rejected.push({ row, reason });
      else accepted.push(row);
    }

    if (accepted.length === 0) {
      // Nothing valid to write — don't touch the file or make a backup.
      return {
        op: input.op,
        path: input.path,
        row_count: existingRows.length,
        upserted: 0,
        rejected,
      };
    }

    // Build the merged column order: existing columns, then any new ones, with
    // the key column guaranteed present and first.
    const columnOrder = mergeColumns(keyColumn, existingCols, accepted);

    // Index existing rows by key; replace on match, else append.
    const byKey = new Map<string, number>();
    existingRows.forEach((row, i) => {
      const k = (row[keyColumn] ?? "").trim();
      if (k) byKey.set(k, i);
    });
    const merged = existingRows.slice();
    let upserted = 0;
    for (const row of accepted) {
      const k = (row[keyColumn] ?? "").trim();
      const at = byKey.get(k);
      if (at !== undefined) {
        merged[at] = { ...merged[at], ...row };
      } else {
        byKey.set(k, merged.length);
        merged.push(row);
      }
      upserted += 1;
    }

    // Back up the prior file (if any) before overwriting, so a bad run can't
    // destroy accumulated data.
    let backupRel: string | undefined;
    if (exists) {
      backupRel = backupPath(input.path);
      const backupAbs = resolveContainedWorkspacePath(agentRoot, backupRel);
      await copyFile(abs, backupAbs);
    }

    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, writeCsv(columnOrder, merged), "utf8");

    return {
      op: input.op,
      path: input.path,
      row_count: merged.length,
      upserted,
      rejected: rejected.length > 0 ? rejected : undefined,
      backup_path: backupRel,
    };
  },
});

type Row = Record<string, string>;

function normalizeWhere(
  where: Record<string, string | number> | undefined,
): [string, string][] {
  if (!where) return [];
  return Object.entries(where).map(([col, val]) => [col, String(val).trim().toLowerCase()]);
}

function stringifyRow(raw: Record<string, string | number>): Row {
  const row: Row = {};
  for (const [k, v] of Object.entries(raw)) row[k] = String(v);
  return row;
}

/** Returns a rejection reason, or "" if the row passes the (optional) spec. */
function validateRow(
  row: Row,
  columns: { name: string; required?: boolean; type?: "string" | "number" }[] | undefined,
): string {
  if (!columns) return "";
  for (const col of columns) {
    const present = Object.prototype.hasOwnProperty.call(row, col.name);
    const value = (row[col.name] ?? "").trim();
    if (col.required && value === "") {
      return `missing required column "${col.name}"`;
    }
    if (col.type === "number" && present && value !== "" && !/^-?\d+(\.\d+)?$/.test(value)) {
      return `column "${col.name}" must be a number, got "${value}"`;
    }
  }
  return "";
}

function mergeColumns(keyColumn: string, existing: string[], rows: Row[]): string[] {
  const order: string[] = [];
  const seen = new Set<string>();
  const add = (c: string) => {
    if (!seen.has(c)) {
      seen.add(c);
      order.push(c);
    }
  };
  add(keyColumn);
  existing.forEach(add);
  for (const row of rows) Object.keys(row).forEach(add);
  return order;
}

function backupPath(relPath: string): string {
  // Sanitize the ISO timestamp into a filename-safe token.
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const dot = relPath.lastIndexOf(".");
  if (dot <= relPath.lastIndexOf("/")) return `${relPath}.${ts}.bak.csv`;
  return `${relPath.slice(0, dot)}.${ts}.bak${relPath.slice(dot)}`;
}

async function fileExists(abs: string): Promise<boolean> {
  const s = await stat(abs).catch(() => null);
  return !!s?.isFile();
}

async function readTable(abs: string): Promise<{ rows: Row[]; columns: string[] }> {
  const raw = await readFile(abs, "utf8").catch((error) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  });
  return parseCsv(raw);
}

/** Minimal RFC4180-ish CSV parser (handles quoted fields, commas, embedded
 *  quotes and newlines). First non-empty record is the header. */
function parseCsv(text: string): { rows: Row[]; columns: string[] } {
  const records: string[][] = [];
  let field = "";
  let record: string[] = [];
  let inQuotes = false;
  let started = false;
  const pushField = () => {
    record.push(field);
    field = "";
  };
  const pushRecord = () => {
    pushField();
    records.push(record);
    record = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    started = true;
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ",") {
      pushField();
    } else if (c === "\n") {
      pushRecord();
    } else if (c === "\r") {
      // swallow; \r\n handled by the \n branch
    } else field += c;
  }
  if (started && (field.length > 0 || record.length > 0)) pushRecord();

  const nonEmpty = records.filter((r) => !(r.length === 1 && r[0] === ""));
  if (nonEmpty.length === 0) return { rows: [], columns: [] };
  const columns = nonEmpty[0]!.map((c) => c.trim());
  const rows: Row[] = nonEmpty.slice(1).map((rec) => {
    const row: Row = {};
    columns.forEach((col, idx) => {
      row[col] = rec[idx] ?? "";
    });
    return row;
  });
  return { rows, columns };
}

function writeCsv(columns: string[], rows: Row[]): string {
  const esc = (v: string) =>
    /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  const lines = [columns.map(esc).join(",")];
  for (const row of rows) {
    lines.push(columns.map((c) => esc(row[c] ?? "")).join(","));
  }
  return `${lines.join("\n")}\n`;
}

function resolveAgentSlug(
  context: { agent?: { agentId?: string } } | undefined,
): string {
  const agentSlug =
    typeof context?.agent?.agentId === "string" && context.agent.agentId.length > 0
      ? context.agent.agentId
      : null;
  if (!agentSlug) {
    throw new Error("data_table could not resolve the calling agent's workspace.");
  }
  return agentSlug;
}

