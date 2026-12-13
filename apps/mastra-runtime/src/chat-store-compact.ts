/**
 * Giving the chat database's empty space back to the disk.
 *
 * **Why.** SQLite keeps the pages a row no longer needs inside the file, as
 * free pages, until the file is rewritten. Converting old messages to file
 * pointers (file-ref-convert.ts) empties most of a heavy chat database: on
 * one busy computer, 889 MB of a 1.65 GB file. Without a rewrite the file keeps its
 * size and only fills the free pages again over time.
 *
 * **How.** `VACUUM INTO` writes a compact copy next to the database, which is
 * checked (integrity and the row count of every table) and then put in its
 * place. It needs free disk for the copy only, not twice the file like a plain
 * `VACUUM`, and no temporary files outside the data folder: temporary storage
 * is kept in memory, because a computer's system disk can be tiny (1 GB on
 * one busy computer, which a scan with temporary files once filled).
 *
 * **When.** At start-up, before the store is opened, the one moment with no
 * other connection: swapping the file under an open connection would lose its
 * writes. Only when at least `CHAT_COMPACT_MIN_FREE_BYTES` and
 * `CHAT_COMPACT_MIN_FREE_SHARE` of the file are free, so an ordinary boot only
 * reads three numbers.
 *
 * **Safety.** Nothing is replaced until the copy has passed its checks, and
 * the original's write-ahead log has been folded in first, so it holds no
 * writes the copy lacks. Any failure leaves the original as it was and is not
 * tried again until the file has grown, so a computer short of disk does not
 * pay for a failing copy at every boot.
 */
import { readFile, rename, rm, stat, statfs, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { createClient, type Client } from "@libsql/client";

/** Below this much free space a rewrite is not worth a slower boot. */
export const CHAT_COMPACT_MIN_FREE_BYTES = 256 * 1024 ** 2;

/** And free space must be at least this share of the file. */
export const CHAT_COMPACT_MIN_FREE_SHARE = 0.25;

/** After a failure, wait until the file is this much larger before trying again. */
const RETRY_GROWTH = 1.1;

export type ChatCompactOutcome =
  | { status: "skipped"; reason: string; fileBytes: number; freeBytes: number }
  | { status: "compacted"; fileBytes: number; newBytes: number; tables: number; ms: number }
  | { status: "abandoned"; reason: string; fileBytes: number };

type CompactState = { lastFailedFileBytes?: number };

function statePath(dbPath: string): string {
  return `${dbPath}.compact-state.json`;
}

async function readState(dbPath: string): Promise<CompactState> {
  try {
    return JSON.parse(await readFile(statePath(dbPath), "utf8")) as CompactState;
  } catch {
    return {};
  }
}

async function sizeOf(path: string): Promise<number | null> {
  const info = await stat(path).catch(() => null);
  return info ? info.size : null;
}

async function pragmaNumber(db: Client, name: string): Promise<number> {
  const { rows } = await db.execute(`PRAGMA ${name}`);
  const row = rows[0] as Record<string, unknown> | undefined;
  return Number(row ? Object.values(row)[0] : 0);
}

async function rowCounts(db: Client): Promise<Map<string, number>> {
  const { rows } = await db.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  const counts = new Map<string, number>();
  for (const row of rows) {
    const name = String(row.name);
    const { rows: counted } = await db.execute(`SELECT count(*) AS n FROM "${name.replaceAll('"', '""')}"`);
    counts.set(name, Number(counted[0]?.n ?? 0));
  }
  return counts;
}

function sameCounts(a: Map<string, number>, b: Map<string, number>): string | null {
  if (a.size !== b.size) return `${a.size} tables before, ${b.size} after`;
  for (const [name, count] of a) {
    if (b.get(name) !== count) return `${name}: ${count} rows before, ${b.get(name) ?? "none"} after`;
  }
  return null;
}

/**
 * Rewrites the chat database at `dbPath` without its free pages, when enough
 * of it is free. Call only while nothing else has the database open. Never
 * throws.
 */
export async function compactChatStore(
  dbPath: string,
  opts: { minFreeBytes?: number; minFreeShare?: number; log?: (message: string) => void } = {},
): Promise<ChatCompactOutcome> {
  const started = Date.now();
  const minFreeBytes = opts.minFreeBytes ?? CHAT_COMPACT_MIN_FREE_BYTES;
  const minFreeShare = opts.minFreeShare ?? CHAT_COMPACT_MIN_FREE_SHARE;
  const copyPath = `${dbPath}.compact`;
  let fileBytes = 0;

  if ((await sizeOf(dbPath)) === null) return { status: "skipped", reason: "no database yet", fileBytes: 0, freeBytes: 0 };

  let db: Client | null = createClient({ url: `file:${dbPath}` });
  let copy: Client | null = null;
  try {
    // Fold the write-ahead log into the file first: what the copy is made
    // from, and what is thrown away afterwards, must be the whole database.
    await db.execute("PRAGMA wal_checkpoint(TRUNCATE)");
    const pageSize = await pragmaNumber(db, "page_size");
    fileBytes = (await pragmaNumber(db, "page_count")) * pageSize;
    const freeBytes = (await pragmaNumber(db, "freelist_count")) * pageSize;
    if (freeBytes < minFreeBytes || freeBytes < fileBytes * minFreeShare) {
      return { status: "skipped", reason: "little free space inside the file", fileBytes, freeBytes };
    }
    const state = await readState(dbPath);
    if (state.lastFailedFileBytes && fileBytes < state.lastFailedFileBytes * RETRY_GROWTH) {
      return { status: "skipped", reason: "failed before at about this size", fileBytes, freeBytes };
    }
    const disk = await statfs(dirname(dbPath));
    const needed = (fileBytes - freeBytes) * 1.2 + 64 * 1024 ** 2;
    if (disk.bavail * disk.bsize < needed) {
      throw new Error(`not enough free disk for the copy (${(needed / 1024 ** 2).toFixed(0)}MB needed)`);
    }

    const before = await rowCounts(db);
    await rm(copyPath, { force: true });
    await db.execute("PRAGMA temp_store = MEMORY");
    await db.execute(`VACUUM INTO '${copyPath.replaceAll("'", "''")}'`);
    db.close();
    db = null;

    copy = createClient({ url: `file:${copyPath}` });
    await copy.execute("PRAGMA journal_mode = WAL");
    const { rows: checked } = await copy.execute("PRAGMA quick_check");
    const verdict = String(Object.values((checked[0] ?? {}) as Record<string, unknown>)[0] ?? "");
    if (verdict !== "ok") throw new Error(`the copy failed its integrity check: ${verdict.slice(0, 200)}`);
    const mismatch = sameCounts(before, await rowCounts(copy));
    if (mismatch) throw new Error(`the copy differs from the original (${mismatch})`);
    copy.close();
    copy = null;

    // Closing the last connection folds and removes a write-ahead log. One
    // that is still there may hold writes the main file lacks: stop.
    for (const leftover of [`${copyPath}-wal`, `${dbPath}-wal`]) {
      const size = await sizeOf(leftover);
      if (size !== null && size > 0) throw new Error(`${leftover} still holds ${size} bytes`);
    }
    await rm(`${copyPath}-wal`, { force: true });
    await rm(`${copyPath}-shm`, { force: true });
    await rm(`${dbPath}-wal`, { force: true });
    await rm(`${dbPath}-shm`, { force: true });
    await rename(copyPath, dbPath);
    await rm(statePath(dbPath), { force: true });

    const newBytes = (await sizeOf(dbPath)) ?? 0;
    const ms = Date.now() - started;
    opts.log?.(
      `[chat-store-compact] ${(fileBytes / 1024 ** 2).toFixed(0)}MB -> ${(newBytes / 1024 ** 2).toFixed(0)}MB ` +
        `(${before.size} tables, ${ms}ms)`,
    );
    return { status: "compacted", fileBytes, newBytes, tables: before.size, ms };
  } catch (error) {
    await writeFile(statePath(dbPath), JSON.stringify({ lastFailedFileBytes: fileBytes }), "utf8").catch(
      () => undefined,
    );
    await rm(copyPath, { force: true }).catch(() => undefined);
    await rm(`${copyPath}-wal`, { force: true }).catch(() => undefined);
    await rm(`${copyPath}-shm`, { force: true }).catch(() => undefined);
    return { status: "abandoned", reason: error instanceof Error ? error.message : String(error), fileBytes };
  } finally {
    db?.close();
    copy?.close();
  }
}
