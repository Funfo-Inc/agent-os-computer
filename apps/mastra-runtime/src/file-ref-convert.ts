/**
 * Converting messages saved before file pointers existed (file-ref.ts).
 *
 * A message saved before 0.286.0 still holds each picture an agent read twice.
 * On one busy computer (2026-11-15) that was 118 messages holding 889 MB of a 1.65 GB
 * chat database, and 252 of the 253 pictures in its 40 largest messages still
 * had the identical file on disk. This turns those into the pointer a new
 * message gets, so the chat database stops carrying them.
 *
 * **When.** At start-up, before the chat store is opened: nothing else reads
 * or writes the database then, and nothing else holds memory, which matters
 * because one old message can be tens of MB of JSON. It is a one-time job: a
 * marker in `data/` says it finished, and later boots only read the marker.
 * A boot that runs out of its time budget stops between messages, and the next
 * boot carries on (a converted message is small, so it is never picked again).
 *
 * **What is converted.** A finished file-tool call whose bytes are exactly
 * what a file under the data root holds now: same size, same SHA-256. The
 * file is found from the path the tool wrote in its own result line, looked
 * up from each agent's folder (a message does not say which agent's thread it
 * is in; the hash decides, so a match is always the same bytes). Anything
 * else stays as it is: a picture whose file changed or was removed, bytes from
 * an MCP server, a picture a person attached.
 *
 * **Safety.** The new content replaces the old only if the row is still the
 * one that was read (same length), inside one statement. The JSON of a message
 * is otherwise unchanged. The file is never touched.
 *
 * Freeing the space on disk is the next step's job (chat-store-compact.ts):
 * SQLite keeps the pages a smaller row no longer needs until the file is
 * rewritten.
 */
import { createHash } from "node:crypto";
import { readFile, readdir, realpath, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { createClient, type Client } from "@libsql/client";

import { isRecord } from "./background-runs-util.js";
import {
  carriesFileBytes,
  insideRoot,
  pointAtFile,
  realRootOf,
  sha256OfBase64,
  type FoundFile,
} from "./file-ref.js";

/** Bumped if the conversion ever needs to run again on computers that finished it. */
export const FILE_REF_CONVERT_VERSION = 1;

/** Below this a message cannot hold a file's bytes twice (`INLINE_BINARY_MIN_CHARS` x 2). */
const CANDIDATE_MIN_BYTES = 128 * 1024;

/** A boot spends at most this long converting; the rest waits for the next boot. */
export const FILE_REF_CONVERT_BUDGET_MS = 90_000;

export type ConvertOutcome =
  | { status: "done-before" }
  | {
      status: "converted";
      /** Every candidate was looked at: the marker is written. */
      complete: boolean;
      messages: number;
      files: number;
      /** How much smaller the converted messages are, in bytes of JSON. */
      savedBytes: number;
      /** Pictures left with their bytes because no identical file was found. */
      kept: number;
      ms: number;
    }
  | { status: "abandoned"; reason: string };

function markerPath(dbPath: string): string {
  return `${dbPath}.file-refs.json`;
}

async function finishedBefore(dbPath: string): Promise<boolean> {
  try {
    const marker = JSON.parse(await readFile(markerPath(dbPath), "utf8")) as { version?: unknown };
    return typeof marker.version === "number" && marker.version >= FILE_REF_CONVERT_VERSION;
  } catch {
    return false;
  }
}

/** `path (123 bytes, image/png)`: the line core's file tool writes above a file it read. */
const RESULT_LINE = /^(.*) \((\d+) bytes, [^)]*\)$/;

type FileIndex = {
  realRoot: string;
  agentRoots: string[];
  /** SHA-256 of a file's bytes, by its real path; null when it cannot be read. */
  hashes: Map<string, string | null>;
};

async function fileIndex(root: string): Promise<FileIndex> {
  const realRoot = await realRootOf(root);
  const agentsDir = join(realRoot, "agents");
  const names = await readdir(agentsDir).catch(() => [] as string[]);
  return { realRoot, agentRoots: names.map((name) => join(agentsDir, name)), hashes: new Map() };
}

async function hashOf(index: FileIndex, real: string): Promise<string | null> {
  if (index.hashes.has(real)) return index.hashes.get(real) ?? null;
  const hash = await readFile(real)
    .then((bytes) => createHash("sha256").update(bytes).digest("hex"))
    .catch(() => null);
  index.hashes.set(real, hash);
  return hash;
}

/** The file under the data root that holds exactly the bytes of a stored result, when there is one. */
async function findStoredFile(index: FileIndex, part: Record<string, unknown>): Promise<FoundFile | null> {
  const call = part.toolInvocation as Record<string, unknown>;
  const result = call.result as Record<string, unknown>;
  const data = result.data as string;

  const names = new Set<string>();
  const line = typeof result.text === "string" ? RESULT_LINE.exec(result.text) : null;
  if (line?.[1]) names.add(line[1]);
  const args = isRecord(call.args) ? call.args : null;
  if (typeof args?.path === "string" && args.path) names.add(args.path);
  if (names.size === 0) return null;

  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  const size = Math.floor((data.length * 3) / 4) - padding;
  let sha256: string | null = null;

  for (const name of names) {
    for (const agentRoot of index.agentRoots) {
      const wanted = resolve(agentRoot, name);
      if (!insideRoot(index.realRoot, wanted)) continue;
      const real = await realpath(wanted).catch(() => null);
      if (!real) continue;
      const path = insideRoot(index.realRoot, real);
      if (!path) continue;
      const info = await stat(real).catch(() => null);
      if (!info?.isFile() || info.size !== size) continue;
      sha256 ??= sha256OfBase64(data);
      if ((await hashOf(index, real)) !== sha256) continue;
      const mediaType =
        typeof result.mediaType === "string" && result.mediaType ? result.mediaType : "application/octet-stream";
      return { path, size, mtimeMs: info.mtimeMs, sha256, mediaType };
    }
  }
  return null;
}

type Converted = { content: string; files: number; kept: number } | null;

/** The message's JSON with each file it holds that is still on disk turned into a pointer. */
async function convertContent(index: FileIndex, raw: string): Promise<Converted> {
  let content: unknown;
  try {
    content = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(content) || !Array.isArray(content.parts)) return null;
  let files = 0;
  let kept = 0;
  const parts: unknown[] = [];
  for (const part of content.parts) {
    if (!carriesFileBytes(part)) {
      parts.push(part);
      continue;
    }
    const found = await findStoredFile(index, part);
    if (found) {
      parts.push(pointAtFile(part, found));
      files += 1;
    } else {
      parts.push(part);
      kept += 1;
    }
  }
  if (files === 0) return { content: raw, files, kept };
  return { content: JSON.stringify({ ...content, parts }), files, kept };
}

/**
 * Converts the old messages of `dbPath` (the chat database), resolving files
 * under `root` (the agent computer's data root). Never throws: a failure is
 * reported as `abandoned` and the database is left as it was.
 */
export async function convertStoredFileBytes(
  dbPath: string,
  root: string,
  opts: { budgetMs?: number; log?: (message: string) => void } = {},
): Promise<ConvertOutcome> {
  const started = Date.now();
  const budgetMs = opts.budgetMs ?? FILE_REF_CONVERT_BUDGET_MS;
  if (await finishedBefore(dbPath)) return { status: "done-before" };
  if (!(await stat(dbPath).catch(() => null))) {
    // A new computer has no old messages.
    await writeMarker(dbPath, { messages: 0, files: 0 });
    return { status: "done-before" };
  }

  let db: Client | null = null;
  try {
    db = createClient({ url: `file:${dbPath}` });
    const tables = await db.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'mastra_messages'");
    if (tables.rows.length === 0) {
      await writeMarker(dbPath, { messages: 0, files: 0 });
      return { status: "done-before" };
    }
    const index = await fileIndex(root);
    // octet_length reads a row's size from its header, so this scan does not
    // load every message: it is fast even on a database of several GB. No
    // turn is running at start-up, so every message is settled.
    const candidates = await db.execute({
      sql: "SELECT id, octet_length(content) AS bytes FROM mastra_messages WHERE octet_length(content) > ?",
      args: [CANDIDATE_MIN_BYTES],
    });

    let messages = 0;
    let files = 0;
    let kept = 0;
    let savedBytes = 0;
    let complete = true;
    for (const row of candidates.rows) {
      if (Date.now() - started > budgetMs) {
        complete = false;
        break;
      }
      const id = String(row.id);
      const bytes = Number(row.bytes);
      const read = await db.execute({ sql: "SELECT content FROM mastra_messages WHERE id = ?", args: [id] });
      const raw = read.rows[0]?.content;
      if (typeof raw !== "string") continue;
      const converted = await convertContent(index, raw);
      if (!converted) continue;
      kept += converted.kept;
      if (converted.files === 0) continue;
      const update = await db.execute({
        sql: "UPDATE mastra_messages SET content = ? WHERE id = ? AND octet_length(content) = ?",
        args: [converted.content, id, bytes],
      });
      if (update.rowsAffected !== 1) continue;
      messages += 1;
      files += converted.files;
      savedBytes += bytes - Buffer.byteLength(converted.content);
    }

    if (complete) await writeMarker(dbPath, { messages, files });
    const outcome: ConvertOutcome = {
      status: "converted",
      complete,
      messages,
      files,
      savedBytes,
      kept,
      ms: Date.now() - started,
    };
    if (messages > 0 || !complete) {
      opts.log?.(
        `[file-ref-convert] ${messages} messages, ${files} files now pointers, ` +
          `${(savedBytes / 1024 ** 2).toFixed(0)}MB smaller, ${kept} kept with their bytes, ` +
          `${complete ? "done" : "continues next start"} (${outcome.ms}ms)`,
      );
    }
    return outcome;
  } catch (error) {
    return { status: "abandoned", reason: error instanceof Error ? error.message : String(error) };
  } finally {
    db?.close();
  }
}

async function writeMarker(dbPath: string, totals: { messages: number; files: number }): Promise<void> {
  await writeFile(
    markerPath(dbPath),
    JSON.stringify({ version: FILE_REF_CONVERT_VERSION, finishedAt: new Date().toISOString(), ...totals }),
    "utf8",
  ).catch(() => undefined);
}
