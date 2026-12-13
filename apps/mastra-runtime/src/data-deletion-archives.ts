/**
 * Data deletion inside the archives (docs/data-deletion.md).
 *
 * Older activity records leave this volume for cloud storage as one file per
 * day (`observability-archive.ts`), and run logs did until 0.287.0, which
 * stopped backing them up (background-run-log-retention.ts); the archives
 * already there are handled here until they are removed. Each file holds
 * every agent's rows mixed in. Deleting one agent's, one person's or one
 * connection's data therefore means rewriting each day's file without those
 * rows. The control plane walks its manifest and hands this module presigned
 * URLs, the same boundary the archive export uses: download, filter, upload.
 *
 * A rewrite uploads only when something was removed, and reports `empty` when
 * nothing is left so the control plane deletes the object instead of keeping
 * an empty file. Re-running a rewrite on an already clean file changes nothing.
 */
import { execFile } from "node:child_process";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { promisify } from "node:util";

import {
  activityScopeCondition,
  activityToolCondition,
  fileContainsAny,
  toolNeedles,
  type ActivityDb,
  type ActivityScope,
} from "./data-deletion.js";

const execFileAsync = promisify(execFile);

const DOMAINS = new Set(["spans", "metrics", "logs", "scores", "feedback"]);
/** How many trace ids one day hands to the next. */
export const MAX_CARRIED_TRACES = 20_000;
const LOG_NAME_RE = /^[a-zA-Z0-9._-]+\.ndjson$/;

export type ArchiveFileInput = { domain: string; getUrl: string; putUrl: string };

export type ArchiveFileResult = {
  domain: string;
  rowsBefore: number;
  rowsAfter: number;
  /** Size of the uploaded file; 0 when nothing was uploaded. */
  bytes: number;
  changed: boolean;
  /** Nothing is left: the caller deletes the object and its manifest row. */
  empty: boolean;
};

function sqlPath(path: string): string {
  return `'${path.replaceAll("'", "''")}'`;
}

function lit(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

/** False when the object is not there: a manifest row can outlive its file. */
async function download(url: string, path: string): Promise<boolean> {
  const res = await fetch(url);
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`archive download failed: ${res.status}`);
  await writeFile(path, Buffer.from(await res.arrayBuffer()));
  return true;
}

async function parquetColumns(db: ActivityDb, file: string): Promise<Set<string>> {
  const rows = await db.query<{ column_name: string }>(`DESCRIBE SELECT * FROM read_parquet(${sqlPath(file)})`);
  return new Set(rows.map((row) => String(row.column_name)));
}

async function parquetCount(db: ActivityDb, file: string, where = "TRUE"): Promise<number> {
  const rows = await db.query<{ n: number | bigint }>(
    `SELECT count(*) AS n FROM read_parquet(${sqlPath(file)}) WHERE ${where}`,
  );
  return Number(rows[0]?.n ?? 0);
}

/**
 * Rewrite one day's activity archives without the rows in scope.
 *
 * `files` are that day's partitions, any subset of the five domains. When the
 * spans partition is among them, a trace in scope is removed whole from every
 * domain (a tool's result is copied into later model steps of the same trace).
 * With `toolPrefixes`, only the traces that called those tools go.
 */
export async function rewriteActivityArchiveDay(
  db: ActivityDb,
  input: {
    files: ArchiveFileInput[];
    scope: ActivityScope;
    toolPrefixes?: string[];
    /**
     * Traces already found in scope on the day before. A run that crosses
     * midnight UTC leaves its later events in the next day's file, and those
     * carry only the trace id: without this they would be left behind.
     */
    traceIds?: string[];
  },
): Promise<{ files: ArchiveFileResult[]; traceIds: string[] }> {
  for (const file of input.files) {
    if (!DOMAINS.has(file.domain)) throw new Error(`invalid domain: ${file.domain}`);
  }
  const prefixes = input.toolPrefixes ?? [];
  const dir = await mkdtemp(join(tmpdir(), "deletion-archive-"));
  try {
    const local = new Map<string, string>();
    const missing = new Set<string>();
    for (const file of input.files) {
      const path = join(dir, `${file.domain}.parquet`);
      if (await download(file.getUrl, path)) local.set(file.domain, path);
      else missing.add(file.domain);
    }

    // The traces to drop: found in the spans partition, plus the ones carried
    // over from the day before. Written to their own file before anything is
    // rewritten, and the spans partition itself is rewritten LAST, so a retry
    // after a failed upload can still find them.
    const traces = join(dir, "traces.parquet");
    const carried = (input.traceIds ?? []).slice(0, MAX_CARRIED_TRACES);
    const sources: string[] = [];
    const spans = local.get("spans");
    let spanColumns: Set<string> | null = null;
    if (spans) {
      spanColumns = await parquetColumns(db, spans);
      if (spanColumns.has("traceId")) {
        const scoped = activityScopeCondition(spanColumns, input.scope);
        const tools = prefixes.length > 0 ? activityToolCondition(spanColumns, prefixes) : null;
        const source = `read_parquet(${sqlPath(spans)})`;
        const conditions: string[] = [];
        if (scoped) conditions.push(`traceId IN (SELECT DISTINCT traceId FROM ${source} WHERE ${scoped})`);
        if (tools) conditions.push(`traceId IN (SELECT DISTINCT traceId FROM ${source} WHERE ${tools})`);
        // A redact follows the tool's traces INSIDE the scope; with no scope
        // condition it would take every agent's traces of that tool.
        const usable = prefixes.length > 0 ? Boolean(scoped && tools) : conditions.length > 0;
        if (usable) sources.push(`SELECT DISTINCT traceId FROM ${source} WHERE ${conditions.join(" AND ")}`);
      }
    }
    if (carried.length > 0) {
      sources.push(`SELECT * FROM (VALUES ${carried.map((id) => `(${lit(id)})`).join(", ")}) AS carried(traceId)`);
    }
    const haveTraces = sources.length > 0;
    if (haveTraces) {
      await db.execute(
        `COPY (SELECT DISTINCT traceId FROM (${sources.join(" UNION ALL ")}))
         TO ${sqlPath(traces)} (FORMAT parquet)`,
      );
    }
    // What the next day is told: the dropped traces that really ran today.
    let carryOut = carried;
    if (haveTraces && spans && spanColumns?.has("traceId")) {
      const rows = await db.query<{ traceId: string }>(
        `SELECT DISTINCT traceId FROM read_parquet(${sqlPath(spans)})
         WHERE traceId IN (SELECT traceId FROM read_parquet(${sqlPath(traces)}))
         LIMIT ${MAX_CARRIED_TRACES}`,
      );
      carryOut = rows.map((row) => String(row.traceId));
    }

    const results: ArchiveFileResult[] = [];
    const ordered = [...input.files].sort((a, b) => Number(a.domain === "spans") - Number(b.domain === "spans"));
    for (const file of ordered) {
      if (missing.has(file.domain)) {
        // Nothing to rewrite and nothing left: the caller drops the row.
        results.push({ domain: file.domain, rowsBefore: 0, rowsAfter: 0, bytes: 0, changed: true, empty: true });
        continue;
      }
      const path = local.get(file.domain) as string;
      const columns = await parquetColumns(db, path);
      const drop: string[] = [];
      if (haveTraces && columns.has("traceId")) {
        drop.push(`traceId IN (SELECT traceId FROM read_parquet(${sqlPath(traces)}))`);
      }
      // Rows outside any trace are matched on their own columns. A redact
      // only follows the traces that used the tool.
      if (prefixes.length === 0) {
        const own = activityScopeCondition(columns, input.scope);
        if (own) drop.push(own);
      }
      const rowsBefore = await parquetCount(db, path);
      if (rowsBefore === 0) {
        // An emptied file whose removal did not go through last time: say so
        // again, so the caller deletes the object and its manifest row.
        results.push({ domain: file.domain, rowsBefore: 0, rowsAfter: 0, bytes: 0, changed: true, empty: true });
        continue;
      }
      if (drop.length === 0) {
        results.push({ domain: file.domain, rowsBefore, rowsAfter: rowsBefore, bytes: 0, changed: false, empty: false });
        continue;
      }
      const keep = `NOT COALESCE(${drop.map((condition) => `(${condition})`).join(" OR ")}, FALSE)`;
      const rowsAfter = await parquetCount(db, path, keep);
      if (rowsAfter === rowsBefore) {
        results.push({ domain: file.domain, rowsBefore, rowsAfter, bytes: 0, changed: false, empty: false });
        continue;
      }
      // An emptied file is uploaded too (with no rows) rather than left for
      // the caller to delete: if that delete fails, the rows are still gone,
      // and a retry sees an empty file instead of one it can no longer match
      // (the spans that named its traces are rewritten right after).
      const out = join(dir, `${file.domain}.out.parquet`);
      await db.execute(
        `COPY (SELECT * FROM read_parquet(${sqlPath(path)}) WHERE ${keep})
         TO ${sqlPath(out)} (FORMAT parquet, COMPRESSION zstd)`,
      );
      const bytes = await readFile(out);
      const res = await fetch(file.putUrl, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: bytes,
      });
      if (!res.ok) {
        throw new Error(`archive upload failed: ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`);
      }
      results.push({ domain: file.domain, rowsBefore, rowsAfter, bytes: bytes.byteLength, changed: true, empty: rowsAfter === 0 });
    }
    return { files: results, traceIds: carryOut };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export type RunLogArchiveResult = {
  filesBefore: number;
  filesAfter: number;
  /** Sum of the remaining logs' sizes, pre-compression. */
  rawBytes: number;
  /** Size of the uploaded archive; 0 when nothing was uploaded. */
  archiveBytes: number;
  changed: boolean;
  empty: boolean;
};

function safeRunFileId(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 160) || "unknown";
}

/**
 * Rewrite one day's run-log archive (`<runId>.ndjson` files in a tar.gz)
 * without the logs of the given runs. With `toolPrefixes` it is narrower,
 * not wider: of the given runs, only the logs that recorded a call to those
 * tools go. The runs are the scope either way; a log outside them is never
 * touched, whatever it contains.
 */
export async function rewriteRunLogArchiveDay(input: {
  getUrl: string;
  putUrl: string;
  runIds?: string[];
  toolPrefixes?: string[];
}): Promise<RunLogArchiveResult> {
  const dropNames = new Set((input.runIds ?? []).map((runId) => `${safeRunFileId(runId)}.ndjson`));
  if (dropNames.size === 0) throw new Error("runIds required: they are the scope");
  const needles = toolNeedles(input.toolPrefixes ?? []);
  const dir = await mkdtemp(join(tmpdir(), "deletion-run-logs-"));
  try {
    const archive = join(dir, "in.tar.gz");
    if (!(await download(input.getUrl, archive))) {
      return { filesBefore: 0, filesAfter: 0, rawBytes: 0, archiveBytes: 0, changed: true, empty: true };
    }
    const extracted = join(dir, "logs");
    await mkdir(extracted);
    // --no-same-owner / no absolute names: the archive is ours, but extract it
    // like something that is not.
    await execFileAsync("tar", ["-xzf", archive, "-C", extracted, "--no-same-owner"], { maxBuffer: 1024 * 1024 });

    const names = (await readdir(extracted)).filter((name) => LOG_NAME_RE.test(name)).sort();
    const keep: string[] = [];
    let rawBytes = 0;
    for (const name of names) {
      const path = join(extracted, name);
      const drop = dropNames.has(name) && (needles.length === 0 || (await fileContainsAny(path, needles)));
      if (drop) continue;
      keep.push(name);
      rawBytes += (await stat(path)).size;
    }
    const base = { filesBefore: names.length, filesAfter: keep.length, rawBytes };
    if (keep.length === names.length) return { ...base, archiveBytes: 0, changed: false, empty: names.length === 0 };
    if (keep.length === 0) return { ...base, archiveBytes: 0, changed: true, empty: true };

    const list = join(dir, "files.txt");
    const out = join(dir, "out.tar.gz");
    await writeFile(list, `${keep.join("\n")}\n`, "utf8");
    await execFileAsync("tar", ["-czf", out, "-C", extracted, "-T", list], { maxBuffer: 1024 * 1024 });
    const archiveBytes = (await stat(out)).size;
    const res = await fetch(input.putUrl, {
      method: "PUT",
      headers: { "Content-Type": "application/gzip", "Content-Length": String(archiveBytes) },
      body: Readable.toWeb(createReadStream(out)) as ReadableStream,
      duplex: "half",
    } as RequestInit & { duplex: "half" });
    if (!res.ok) {
      throw new Error(`run-log archive upload failed: ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`);
    }
    return { ...base, archiveBytes, changed: true, empty: false };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
