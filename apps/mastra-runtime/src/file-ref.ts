/**
 * A file an agent read, kept in the stored chat as a pointer to the file
 * instead of the file's bytes.
 *
 * **Why.** When an agent opens a picture or a PDF with its file tool, core
 * puts the bytes in the tool call twice: in the result, and in the copy made
 * for the model (`providerMetadata.mastra.modelOutput`). Both were saved with
 * the message. On one busy computer (2026-11-15) half a percent of the stored messages
 * held two thirds of the chat database that way: 118 messages, 889 MB of
 * 1,361 MB, and every one of them a picture the agent had read from its own
 * files. The file is already on the agent computer's disk, so the chat was
 * keeping two more copies of it.
 *
 * **What is saved instead.** For a file read through the agent's workspace
 * (`scoped-filesystem.ts` notes where each one came from), the saved tool call
 * holds a short note in place of the bytes, and where the file is:
 * `providerMetadata.mastra.fileRefs` = path, size, time of last change and the
 * SHA-256 of the bytes. Nothing else about the message changes, and the
 * message in memory, which the turn in progress still works from, is never
 * touched: this builds a copy to save.
 *
 * **What the model gets on a later turn.** `ContextBudget` loads the file back
 * from disk into the prompt, inside the same caps as before, when the file
 * still holds exactly those bytes (the hash decides). A file that was changed
 * or removed is not loaded: the model reads the note, which says to open the
 * file again. So only the bytes that were in the conversation can come back
 * through a pointer, never what the file holds now.
 *
 * **What stays as it was.** Bytes that did not come from a file on this disk
 * (an MCP server's picture, a screenshot), a file read before a restart, and a
 * file that changed between being read and the message being saved: all are
 * saved with their bytes, as before. A picture a person attached is not a tool
 * call and is never touched. Messages saved before this existed are converted
 * once, at start-up, when the same file is still on disk (file-ref-convert.ts).
 */
import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

import { isRecord } from "./background-runs-util.js";
import { INLINE_BINARY_MIN_CHARS, inlineBinaryNote, looksLikeInlineBinary } from "./inline-binary.js";

/** Where a saved tool call keeps its pointers, under `providerMetadata.mastra`. */
export const FILE_REFS_KEY = "fileRefs";

/**
 * What the model reads where the bytes used to be, until they are loaded back.
 * The tool's own line above it names the file.
 */
export const FILE_REF_NOTE =
  "[The picture or file this tool returned is kept as a file, not in the conversation. To look at it again, open the file named above again.]";

export type StoredFileRef = {
  /**
   * Which entry of the model's copy (`modelOutput.value`) the note stands in
   * for, or -1 when the call had no copy for the model.
   */
  entry: number;
  /** Where the file is, from the agent computer's data root, with `/`. */
  path: string;
  size: number;
  mtimeMs: number;
  /** SHA-256 of the file's bytes, in hex. */
  sha256: string;
  mediaType: string;
};

const SHA256_HEX = /^[0-9a-f]{64}$/;

/** A pointer as stored, or null for anything that is not one. */
export function parseStoredFileRef(value: unknown): StoredFileRef | null {
  if (!isRecord(value)) return null;
  const { entry, path, size, mtimeMs, sha256, mediaType } = value;
  if (typeof entry !== "number" || !Number.isInteger(entry) || entry < -1) return null;
  if (typeof path !== "string" || path.length === 0 || path.length > 4096) return null;
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) return null;
  if (typeof mtimeMs !== "number" || !Number.isFinite(mtimeMs)) return null;
  if (typeof sha256 !== "string" || !SHA256_HEX.test(sha256)) return null;
  if (typeof mediaType !== "string" || mediaType.length === 0 || mediaType.length > 255) return null;
  return { entry, path, size, mtimeMs, sha256, mediaType };
}

// --- where recently read files came from ---------------------------------------

type FileRead = { path: string; size: number; mtimeMs: number };

/** Enough for every file read between two saves many times over; an entry is three short fields. */
const READS_MAX = 2_000;

/** By the SHA-256 of the bytes. Insertion order is age, so the first key is the oldest. */
const reads = new Map<string, FileRead>();

function decodedLength(base64: string): number {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

export function sha256OfBase64(base64: string): string {
  return createHash("sha256").update(Buffer.from(base64, "base64")).digest("hex");
}

/**
 * Remembers that `base64` is what `absolutePath` held when it was read, so the
 * message that carries those bytes can point at the file when it is saved.
 * Called by the workspace filesystem after a base64 read. Never throws: a file
 * that cannot be noted is saved with its bytes, which is what happened before.
 */
export async function noteFileRead(absolutePath: string, base64: string): Promise<void> {
  if (base64.length < INLINE_BINARY_MIN_CHARS) return;
  try {
    const real = await realpath(absolutePath);
    const info = await stat(real);
    // The size check drops a read that raced a write: the bytes in hand are
    // then not what the file holds, and the pointer would be to something else.
    if (!info.isFile() || info.size !== decodedLength(base64)) return;
    const key = sha256OfBase64(base64);
    reads.delete(key);
    reads.set(key, { path: real, size: info.size, mtimeMs: info.mtimeMs });
    while (reads.size > READS_MAX) {
      const oldest = reads.keys().next().value;
      if (oldest === undefined) break;
      reads.delete(oldest);
    }
  } catch {
    // Unreadable or gone already: nothing to point at.
  }
}

/** For tests: forget every noted read. */
export function resetFileReads(): void {
  reads.clear();
}

// --- the data root ----------------------------------------------------------------

const realRoots = new Map<string, string>();

export async function realRootOf(root: string): Promise<string> {
  const known = realRoots.get(root);
  if (known) return known;
  const real = await realpath(resolve(root));
  realRoots.set(root, real);
  return real;
}

/** `path` from `root` with `/`, or null when it is not inside `root`. */
export function insideRoot(root: string, path: string): string | null {
  const rel = relative(root, path);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return sep === "/" ? rel : rel.split(sep).join("/");
}

// --- saving: bytes out, pointer in ---------------------------------------------------

/** A pointer before it is placed in a tool call: everything but the entry it stands in for. */
export type FoundFile = Omit<StoredFileRef, "entry">;

/**
 * Where a result's bytes came from, by the result object. Core saves the
 * messages of a turn more than once (after each step, then at the end) and
 * hands over the same objects each time, so the hash of a picture is worked
 * out once. Only a find is remembered: a miss may be found by the next save.
 */
const foundByResult = new WeakMap<object, FoundFile>();

function sameBytes(candidate: unknown, base64: string): boolean {
  if (typeof candidate !== "string") return false;
  if (candidate.length === base64.length) return candidate === base64;
  if (!candidate.startsWith("data:")) return false;
  const comma = candidate.indexOf(",");
  return comma > 0 && candidate.length - comma - 1 === base64.length && candidate.endsWith(base64);
}

/** The file on this disk that holds exactly the bytes of `result`, when there is one. */
async function findFile(result: Record<string, unknown>, root: string): Promise<FoundFile | null> {
  const sha256 = sha256OfBase64(result.data as string);
  const read = reads.get(sha256);
  if (!read) return null;
  const path = insideRoot(await realRootOf(root), read.path);
  if (!path) return null;
  // Changed or removed since it was read: the pointer would not lead back to
  // these bytes, so they are saved as they are.
  const now = await stat(read.path).catch(() => null);
  if (!now || !now.isFile() || now.size !== read.size || now.mtimeMs !== read.mtimeMs) return null;
  const mediaType =
    typeof result.mediaType === "string" && result.mediaType ? result.mediaType : "application/octet-stream";
  return { path, size: read.size, mtimeMs: read.mtimeMs, sha256, mediaType };
}

/** The tool call with a note where its bytes were, and the pointer next to it. */
export function pointAtFile(part: Record<string, unknown>, found: FoundFile): Record<string, unknown> {
  const call = part.toolInvocation as Record<string, unknown>;
  const result = call.result as Record<string, unknown>;
  const data = result.data as string;
  const ref: StoredFileRef = { entry: -1, ...found };

  const metadata = isRecord(part.providerMetadata) ? part.providerMetadata : {};
  const mastra = isRecord(metadata.mastra) ? metadata.mastra : {};
  let modelOutput = mastra.modelOutput;
  if (isRecord(modelOutput) && modelOutput.type === "content" && Array.isArray(modelOutput.value)) {
    const value = modelOutput.value.map((entry: unknown, index: number) => {
      if (ref.entry !== -1 || !isRecord(entry) || entry.type === "text" || !sameBytes(entry.data, data)) {
        return entry;
      }
      ref.entry = index;
      return { type: "text", text: FILE_REF_NOTE };
    });
    if (ref.entry !== -1) modelOutput = { ...modelOutput, value };
  }

  return {
    ...part,
    toolInvocation: { ...call, result: { ...result, data: inlineBinaryNote(data.length) } },
    providerMetadata: {
      ...metadata,
      mastra: {
        ...mastra,
        ...(modelOutput === undefined ? {} : { modelOutput }),
        [FILE_REFS_KEY]: [ref],
      },
    },
  };
}

/** A finished file-tool call that still carries a file's bytes. */
export function carriesFileBytes(part: unknown): part is Record<string, unknown> {
  if (!isRecord(part) || part.type !== "tool-invocation") return false;
  const call = part.toolInvocation;
  if (!isRecord(call) || call.state !== "result") return false;
  const result = call.result;
  if (!isRecord(result) || result.__workspaceMedia !== true) return false;
  return typeof result.data === "string" && looksLikeInlineBinary(result.data);
}

async function partWithFileRef(part: unknown, root: string): Promise<unknown> {
  if (!carriesFileBytes(part)) return part;
  const result = (part.toolInvocation as Record<string, unknown>).result as Record<string, unknown>;
  let found = foundByResult.get(result) ?? null;
  if (!found) {
    found = await findFile(result, root).catch(() => null);
    if (found) foundByResult.set(result, found);
  }
  return found ? pointAtFile(part, found) : part;
}

async function mapShared<T>(list: readonly T[], change: (entry: T) => Promise<T>): Promise<readonly T[]> {
  let copy: T[] | null = null;
  for (let index = 0; index < list.length; index += 1) {
    const next = await change(list[index] as T);
    if (next === list[index]) continue;
    copy ??= list.slice();
    copy[index] = next;
  }
  return copy ?? list;
}

async function messageWithFileRefs<T>(message: T, root: string): Promise<T> {
  if (!isRecord(message)) return message;
  const content = message.content;
  if (!isRecord(content) || !Array.isArray(content.parts)) return message;
  const parts = await mapShared(content.parts as unknown[], (part) => partWithFileRef(part, root));
  if (parts === content.parts) return message;
  return { ...message, content: { ...content, parts } } as T;
}

/**
 * The messages as they are saved: a file the agent read from this disk is a
 * pointer, not its bytes. The same array comes back when nothing changed, and
 * neither the input nor anything it holds is ever changed. Never throws: a
 * message that cannot be worked on is saved as it is.
 */
export async function messagesWithFileRefs<T>(messages: readonly T[], root: string): Promise<readonly T[]> {
  try {
    return await mapShared(messages, (message) => messageWithFileRefs(message, root));
  } catch {
    return messages;
  }
}

// --- reading the pointers back ---------------------------------------------------------

/**
 * The pointers each stored tool call holds, by tool call id. `messages` are
 * stored messages (`{ content: { format: 2, parts } }`).
 */
export function fileRefsByToolCall(messages: readonly unknown[]): Map<string, StoredFileRef[]> {
  const byCall = new Map<string, StoredFileRef[]>();
  for (const message of messages) {
    if (!isRecord(message)) continue;
    const content = message.content;
    if (!isRecord(content) || !Array.isArray(content.parts)) continue;
    for (const part of content.parts) {
      if (!isRecord(part) || part.type !== "tool-invocation") continue;
      const call = part.toolInvocation;
      const metadata = part.providerMetadata;
      if (!isRecord(call) || typeof call.toolCallId !== "string" || !isRecord(metadata)) continue;
      const stored = isRecord(metadata.mastra) ? metadata.mastra[FILE_REFS_KEY] : null;
      if (!Array.isArray(stored)) continue;
      const refs = stored.map(parseStoredFileRef).filter((ref): ref is StoredFileRef => ref !== null);
      if (refs.length > 0) byCall.set(call.toolCallId, refs);
    }
  }
  return byCall;
}

/**
 * The file's bytes as base64, when the file under `root` still holds exactly
 * what the pointer was made from. Null for a file that was changed, removed,
 * or is not inside `root` (by its path, and again once links are followed).
 */
export async function loadFileRef(root: string, ref: StoredFileRef): Promise<string | null> {
  try {
    const realRoot = await realRootOf(root);
    const wanted = resolve(realRoot, ref.path);
    if (!insideRoot(realRoot, wanted)) return null;
    const real = await realpath(wanted);
    if (!insideRoot(realRoot, real)) return null;
    const info = await stat(real);
    if (!info.isFile() || info.size !== ref.size) return null;
    const bytes = await readFile(real);
    if (bytes.byteLength !== ref.size) return null;
    if (createHash("sha256").update(bytes).digest("hex") !== ref.sha256) return null;
    return bytes.toString("base64");
  } catch {
    return null;
  }
}
