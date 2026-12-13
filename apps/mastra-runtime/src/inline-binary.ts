/**
 * Taking a file's bytes out of a value before it is logged or sent.
 *
 * **Why.** A tool that reads a picture or a PDF returns the file as base64
 * inside its result, and core keeps a second copy for the model under
 * `providerMetadata.mastra.modelOutput`. Both copies ride along wherever the
 * result goes: the run event log, the live stream, and the stored thread that
 * the chat loads its history from. On one computer (2026-11-12) one message held
 * 16 page images that way and was 79 MB; a single `tool-result` event for a
 * 2.9 MB page was 7.7 MB.
 *
 * Nothing that receives those values shows the bytes. The chat prints a tool
 * result as text, so megabytes of base64 land in a small scroll box, and the
 * model's copy is displayed by nothing at all. The one exception is the
 * screenshot card, which draws an inline picture when the upload to storage
 * failed; `inlineBinaryLimitsFor` leaves that tool room for one picture.
 *
 * **What counts as a file's bytes.** A string of at least
 * `INLINE_BINARY_MIN_CHARS` whose start, middle and end are all base64 (or a
 * `data:` URL of it). The check is by content, not by key, so it also covers
 * results whose shape this code has never seen (an MCP server's picture, an
 * audio clip). Long text is never matched: prose, JSON, HTML and code all have
 * spaces or punctuation in any 256 characters.
 *
 * The stored message and the model's own request are not touched here. This is
 * only about what leaves the runtime for a reader.
 */
import { isRecord } from "./background-runs-util.js";

/** A string shorter than this is never treated as a file's bytes. */
export const INLINE_BINARY_MIN_CHARS = 64 * 1024;

const SAMPLE_CHARS = 256;
const BASE64_SAMPLE = /^[A-Za-z0-9+/_-]+={0,2}$/;
const DATA_URL_HEAD = /^data:[^,]{0,200};base64,/;

/**
 * Keys under which core keeps the copy of a tool result made for the model.
 * No reader displays it, so bytes found there are always left out.
 */
const MODEL_COPY_KEYS = new Set(["providerMetadata", "callProviderMetadata", "providerOptions"]);

const WALK_MAX_DEPTH = 64;

export type InlineBinaryLimits = {
  /** A piece longer than this (in base64 characters) is always left out. */
  keepPieceChars: number;
  /** Pieces are kept, in the order they are met, until they add up to this. */
  keepTotalChars: number;
};

export type InlineBinaryTally = {
  keptChars: number;
  omittedChars: number;
  omittedCount: number;
};

/** Nothing is kept. What every tool gets unless its card draws from the bytes. */
export const NO_INLINE_BINARY: InlineBinaryLimits = { keepPieceChars: 0, keepTotalChars: 0 };

/**
 * One picture of up to about 750 KB: a screenshot of a page. Larger ones are
 * left out like any other file; the card then shows no picture, which is what
 * it already does for a screenshot it cannot read.
 */
export const DRAWN_INLINE_BINARY: InlineBinaryLimits = {
  keepPieceChars: 1024 * 1024,
  keepTotalChars: 1024 * 1024,
};

/**
 * Tools whose chat card draws a picture from the bytes in the result.
 * `browser_screenshot` returns a storage path, and falls back to the bytes
 * themselves only when the upload failed (tools/browser.ts).
 */
const DRAWN_INLINE_TOOLS = new Set(["browser_screenshot"]);

/** How much inline file data a call of this tool may keep for a reader. */
export function inlineBinaryLimitsFor(toolName: unknown): InlineBinaryLimits {
  return typeof toolName === "string" && DRAWN_INLINE_TOOLS.has(toolName)
    ? DRAWN_INLINE_BINARY
    : NO_INLINE_BINARY;
}

export function newInlineBinaryTally(): InlineBinaryTally {
  return { keptChars: 0, omittedChars: 0, omittedCount: 0 };
}

/** True when the string is a file's bytes written as base64. */
export function looksLikeInlineBinary(value: string): boolean {
  if (value.length < INLINE_BINARY_MIN_CHARS) return false;
  const head = DATA_URL_HEAD.exec(value.slice(0, 512));
  const start = head ? head[0].length : 0;
  const middle = start + Math.floor((value.length - start) / 2);
  for (const at of [start, middle, value.length - SAMPLE_CHARS]) {
    if (!BASE64_SAMPLE.test(value.slice(at, at + SAMPLE_CHARS))) return false;
  }
  return true;
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** What stands in for bytes that were left out. People see it in a tool card. */
export function inlineBinaryNote(base64Chars: number): string {
  return `[file contents not shown: ${formatSize(Math.floor((base64Chars * 3) / 4))}]`;
}

function isPlainObject(value: object): value is Record<string, unknown> {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * The value with its inline file bytes replaced by a short note.
 *
 * Returns the SAME reference when nothing was replaced, and otherwise a copy
 * that shares every untouched part with the input. The input is never changed:
 * a stored message read from memory, or a stream chunk core is still using,
 * must keep its bytes for the model.
 *
 * `tally` adds up what was kept and left out. Passing the same tally to
 * several calls makes them share one `keepTotalChars` allowance.
 */
export function withoutInlineBinary<T>(
  value: T,
  limits: InlineBinaryLimits,
  tally: InlineBinaryTally = newInlineBinaryTally(),
): T {
  return walk(value, limits, tally, 0, false) as T;
}

function walk(
  value: unknown,
  limits: InlineBinaryLimits,
  tally: InlineBinaryTally,
  depth: number,
  modelCopy: boolean,
): unknown {
  if (typeof value === "string") {
    if (!looksLikeInlineBinary(value)) return value;
    return keepOrNote(value, value.length, limits, tally, modelCopy);
  }
  if (value === null || typeof value !== "object" || depth > WALK_MAX_DEPTH) return value;
  if (value instanceof Uint8Array) {
    // Bytes that were never encoded serialize as one number per byte.
    const asChars = Math.ceil((value.byteLength * 4) / 3);
    if (asChars < INLINE_BINARY_MIN_CHARS) return value;
    return keepOrNote(value, asChars, limits, tally, modelCopy);
  }
  if (Array.isArray(value)) {
    let copy: unknown[] | null = null;
    for (let index = 0; index < value.length; index += 1) {
      const next = walk(value[index], limits, tally, depth + 1, modelCopy);
      if (next === value[index]) continue;
      copy ??= value.slice();
      copy[index] = next;
    }
    return copy ?? value;
  }
  if (!isRecord(value) || !isPlainObject(value)) return value;
  let copy: Record<string, unknown> | null = null;
  for (const key of Object.keys(value)) {
    const next = walk(value[key], limits, tally, depth + 1, modelCopy || MODEL_COPY_KEYS.has(key));
    if (next === value[key]) continue;
    copy ??= { ...value };
    copy[key] = next;
  }
  return copy ?? value;
}

function keepOrNote(
  value: unknown,
  chars: number,
  limits: InlineBinaryLimits,
  tally: InlineBinaryTally,
  modelCopy: boolean,
): unknown {
  const fits =
    !modelCopy &&
    chars <= limits.keepPieceChars &&
    tally.keptChars + chars <= limits.keepTotalChars;
  if (fits) {
    tally.keptChars += chars;
    return value;
  }
  tally.omittedChars += chars;
  tally.omittedCount += 1;
  return inlineBinaryNote(chars);
}
