import {
  appendFile,
  mkdir,
  open,
  readFile,
  rename,
  stat,
  writeFile,
} from "node:fs/promises";
import { StringDecoder } from "node:string_decoder";

import type { RuntimeState } from "./agents.js";
import type {
  BackgroundRunEvent,
  BackgroundRunRecord,
  BackgroundRunStatus,
} from "./background-runs-types.js";
import {
  backgroundRunEventPath,
  backgroundRunEventsDir,
  backgroundRunPath,
  backgroundRunsDir,
  errorMessage,
  frameFromChunk,
  framesOfPayload,
  isTerminalStatus,
  frameTypesOfPayload,
  normalizeEventPayload,
  sleep,
} from "./background-runs-util.js";
import { trimRunStreamChunk } from "./stream-chunk-trim.js";

// Hot-cache + throttled record persistence and the NDJSON event log /
// stream replay. Extracted verbatim from background-runs.ts (no behavior change).
const BACKGROUND_RUN_RECORD_FLUSH_MS = 250;
const STREAM_REPLAY_POLL_MS = 250;
// SSE comment heartbeat cadence for quiet stretches of a live stream (long
// tool calls, waiting_approval). Keeps idle-timeout-happy proxies from
// killing the connection and lets the browser's stall watchdog distinguish
// "agent is thinking" from "connection is dead".
const STREAM_HEARTBEAT_MS = 20_000;

export async function readBackgroundRun(state: RuntimeState, runId: string): Promise<BackgroundRunRecord | null> {
  if (!runId) return null;
  const cached = state.runRecords.get(runId);
  if (cached) return cached as BackgroundRunRecord;
  return readBackgroundRunFile(backgroundRunPath(state, runId));
}

export async function readBackgroundRunFile(path: string): Promise<BackgroundRunRecord | null> {
  try {
    const raw = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
    if (typeof raw?.runId !== "string") return null;
    // We migrated record schema from v1 to v2 in this change. v1 records are
    // still readable; treat them as v2 with a missing `runtimeEpoch` (which
    // forces fail-fast recovery on next boot if they were in flight).
    const version = raw.version;
    if (version !== 1 && version !== 2) return null;
    return raw as unknown as BackgroundRunRecord;
  } catch {
    return null;
  }
}

/**
 * Throttled persistence: the in-memory copy is the source of truth during a
 * run. Disk writes are coalesced — we flush on (a) status transition, (b)
 * once `BACKGROUND_RUN_RECORD_FLUSH_MS` has elapsed since the last flush.
 * Terminal transitions always flush so the on-disk record reflects the
 * resolved state.
 */
export async function persistBackgroundRun(
  state: RuntimeState,
  run: BackgroundRunRecord,
): Promise<BackgroundRunRecord> {
  const stamped: BackgroundRunRecord = {
    ...run,
    version: 2,
    runtimeEpoch: run.runtimeEpoch ?? state.runtimeEpoch,
  };
  state.runRecords.set(stamped.runId, stamped);

  const prior = (state.runRecords.get(`${stamped.runId}__diskMeta`) as
    | { lastFlushMs: number; lastStatus: BackgroundRunStatus }
    | undefined) ?? { lastFlushMs: 0, lastStatus: stamped.status };
  const now = Date.now();
  const statusChanged = prior.lastStatus !== stamped.status;
  const elapsed = now - prior.lastFlushMs;
  const terminal = isTerminalStatus(stamped.status);
  if (statusChanged || terminal || elapsed >= BACKGROUND_RUN_RECORD_FLUSH_MS) {
    await mkdir(backgroundRunsDir(state), { recursive: true });
    await writeFileAtomic(
      backgroundRunPath(state, stamped.runId),
      `${JSON.stringify(stamped, null, 2)}\n`,
    );
    state.runRecords.set(`${stamped.runId}__diskMeta`, {
      lastFlushMs: now,
      lastStatus: stamped.status,
    });
  }
  if (terminal) {
    // Schedule a delayed cache eviction so any read inflight still gets the
    // fresh record; final cleanup happens in processBackgroundRun.finally.
  }
  return stamped;
}

/**
 * Atomic write via tmp + rename. Used for the run record file because it is
 * read by other endpoints concurrently — a partial JSON would surface to the
 * chat client as `run not found` immediately after a 200 from the enqueue
 * endpoint. The event NDJSON file does NOT use this path (see appendRunEvent).
 */
export async function writeFileAtomic(path: string, contents: string): Promise<void> {
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2, 10)}.tmp`;
  await writeFile(tmp, contents, "utf8");
  try {
    await rename(tmp, path);
  } catch (error) {
    await writeFile(path, contents, "utf8").catch(() => undefined);
    throw error;
  }
}

// =============================================================================
// NDJSON event log
// =============================================================================

export async function appendRunEvent(
  state: RuntimeState,
  run: BackgroundRunRecord,
  event: { type: BackgroundRunEvent["type"]; payload: string },
): Promise<BackgroundRunRecord> {
  const nextSeq = run.eventSeq + 1;
  const nextRun = await persistBackgroundRun(state, {
    ...run,
    eventSeq: nextSeq,
    updatedAt: new Date().toISOString(),
  });
  const record: BackgroundRunEvent = {
    seq: nextSeq,
    type: event.type,
    payload: normalizeEventPayload(event.payload, nextSeq),
    createdAt: new Date().toISOString(),
  };
  await mkdir(backgroundRunEventsDir(state), { recursive: true });
  await appendFile(
    backgroundRunEventPath(state, run.runId),
    `${JSON.stringify(record)}\n`,
    "utf8",
  );
  return nextRun;
}

/**
 * How much of an event log is read from disk at a time. The log is never held
 * whole: on one computer (2026-11-12) one run's log was 460 MB, and reading it in
 * one piece, as both readers below used to, took the agent computer down.
 */
export const EVENT_LOG_READ_BYTES = 1024 * 1024;

/**
 * Puts a file's lines back together from the pieces it is read in.
 *
 * Only the new piece is searched for a line end. Appending each piece to one
 * string and splitting that, as the readers did, searches a long unfinished
 * line again on every read: a 41 MB line took 41 passes over it.
 */
export class LineAssembler {
  private pending: string[] = [];

  /** Takes the next piece and returns the lines it completed. */
  push(piece: string): string[] {
    const lines: string[] = [];
    let start = 0;
    for (;;) {
      const end = piece.indexOf("\n", start);
      if (end < 0) break;
      lines.push(this.finish(piece.slice(start, end)));
      start = end + 1;
    }
    if (start < piece.length) this.pending.push(start === 0 ? piece : piece.slice(start));
    return lines;
  }

  /** True while a line has started and not ended. */
  get hasPending(): boolean {
    return this.pending.length > 0;
  }

  /** The unfinished last line, which is then forgotten. */
  takePending(): string {
    return this.finish("");
  }

  private finish(end: string): string {
    const line = this.pending.length > 0 ? this.pending.join("") + end : end;
    this.pending = [];
    return line.endsWith("\r") ? line.slice(0, -1) : line;
  }
}

/** A stored event at least this large is checked for bulk a newer trim removes. */
const RETRIM_PAYLOAD_CHARS = 256 * 1024;

/**
 * A stored event as it would be written today.
 *
 * `trimRunStreamChunk` is applied when an event is written, so a log written
 * before a trim was added still holds what that trim now removes: the 41 MB
 * request on every `step-start` of the logs above, and the picture a
 * `tool-result` carried twice. Running the trim again on the way out keeps
 * those logs from reaching a reader, or a browser, at full size. Small
 * events, and large ones with nothing to trim (a long text result), come back
 * as they are.
 */
export function retrimStoredEvent(event: BackgroundRunEvent): BackgroundRunEvent {
  const payload = event.payload;
  if (typeof payload !== "string" || payload.length < RETRIM_PAYLOAD_CHARS) return event;
  const frames = framesOfPayload(payload);
  if (frames.length === 0) return event;
  let changed = false;
  const trimmed = frames.map((frame) => {
    const next = trimRunStreamChunk(frame);
    if (next !== frame) changed = true;
    return next;
  });
  if (!changed) return event;
  return {
    ...event,
    payload: normalizeEventPayload(trimmed.map(frameFromChunk).join(""), event.seq),
  };
}

/**
 * How much one answer from the events route may hold, counted in characters of
 * event payload. Reading the log a piece at a time bounds what is read, not
 * what is answered: every matching event used to be collected and returned at
 * once, so a log of large events was still held whole. Past this the answer
 * ends with `hasMore`, and the caller asks again from `lastSeq`.
 *
 * One event is always returned, however large, so a caller can never be stuck
 * on a page that holds nothing.
 */
export const EVENTS_RESPONSE_MAX_CHARS = 8 * 1024 * 1024;

/**
 * Events after `afterSeq` (exclusive), optionally narrowed to the agent-stream
 * frame types a reader actually renders, up to `maxChars` of them.
 *
 * `lastSeq` is the highest seq SCANNED, not the highest returned. That
 * distinction is what makes filtering safe to paginate through: when a whole
 * page is filtered away the caller still has a cursor to advance past it,
 * instead of asking for the same skipped events forever.
 *
 * `hasMore` says the answer stopped at `maxChars` with log left to read. The
 * next page starts at `lastSeq`. It can be true when nothing readable follows
 * (a torn last line); the next page is then empty and says false.
 *
 * The file is read a piece at a time and each line is dealt with as it
 * completes, so what is held is the events being returned, not the file.
 */
export async function listRunEvents(
  state: RuntimeState,
  runId: string,
  afterSeq: number,
  frameTypes?: ReadonlySet<string>,
  maxChars: number = EVENTS_RESPONSE_MAX_CHARS,
): Promise<{ events: BackgroundRunEvent[]; lastSeq: number; hasMore: boolean }> {
  const path = backgroundRunEventPath(state, runId);
  const events: BackgroundRunEvent[] = [];
  let lastSeq = afterSeq;
  let chars = 0;
  let full = false;
  let leftUnread = false;
  const take = (line: string) => {
    if (!line) return;
    // Past the limit a line is left for the next page: not scanned, so
    // `lastSeq` stays the cursor that page starts from.
    if (full) {
      leftUnread = true;
      return;
    }
    try {
      const parsed = JSON.parse(line) as BackgroundRunEvent;
      if (typeof parsed?.seq !== "number" || parsed.seq <= afterSeq) return;
      if (parsed.seq > lastSeq) lastSeq = parsed.seq;
      if (frameTypes && frameTypes.size > 0) {
        const types = frameTypesOfPayload(parsed.payload ?? "");
        // An event carrying no readable frame (a status/done marker) is not
        // what a frame filter is asking for, so it is dropped rather than
        // passed through — `lastSeq` already carried the cursor past it.
        if (!types.some((type) => frameTypes.has(type))) return;
      }
      const event = retrimStoredEvent(parsed);
      events.push(event);
      chars += typeof event.payload === "string" ? event.payload.length : 0;
      if (chars >= maxChars) full = true;
    } catch {
      // Tolerate a partial trailing write — we'll see it on the next poll.
    }
  };

  const utf8 = new StringDecoder("utf8");
  const assembler = new LineAssembler();
  let offset = 0;
  for (;;) {
    // A log that cannot be read is an empty one here, as it always was.
    const bytes = await readNewBytesFromOffset(path, offset).catch(() => Buffer.alloc(0));
    if (bytes.length === 0) break;
    offset += bytes.length;
    for (const line of assembler.push(utf8.write(bytes))) take(line);
    if (full) break;
  }
  if (full) {
    const size = await stat(path).then((info) => info.size, () => 0);
    const hasMore = leftUnread || assembler.hasPending || size > offset;
    return { events: events.sort((a, b) => a.seq - b.seq), lastSeq, hasMore };
  }
  // A last line with no newline yet: whole if the writer finished, else skipped.
  for (const line of assembler.push(utf8.end())) take(line);
  take(assembler.takePending());
  return { events: events.sort((a, b) => a.seq - b.seq), lastSeq, hasMore: false };
}

/**
 * Every event after `afterSeq`, for a reader inside the runtime that needs
 * the whole log (an evaluation collecting its evidence). It asks page by page
 * like any other caller, so the answer is not silently cut at one page.
 */
export async function listAllRunEvents(
  state: RuntimeState,
  runId: string,
  afterSeq = 0,
  frameTypes?: ReadonlySet<string>,
  maxChars: number = EVENTS_RESPONSE_MAX_CHARS,
): Promise<BackgroundRunEvent[]> {
  const events: BackgroundRunEvent[] = [];
  let after = afterSeq;
  for (;;) {
    const page = await listRunEvents(state, runId, after, frameTypes, maxChars);
    events.push(...page.events);
    if (!page.hasMore || page.lastSeq <= after) return events;
    after = page.lastSeq;
  }
}

/**
 * How many extra poll rounds a terminal run's stream waits for a partial
 * trailing line to complete before giving up on it. A line normally
 * completes within one poll (the append that produced it finishes); a
 * partial line that never completes means the writer died mid-append, and
 * waiting forever would leak the stream.
 */
const STREAM_TERMINAL_TAIL_GRACE_POLLS = 4;

/**
 * How much of a stream may wait in memory for its reader. The replay used to
 * push every event the moment it was read from disk, so a reader slower than
 * the disk (a phone, a proxy, a tab in the background) had the rest of the log
 * queued for it in the runtime's memory. Now the log is read only as fast as
 * the reader takes it.
 */
export const STREAM_QUEUE_BYTES = 4 * 1024 * 1024;
const STREAM_ROOM_POLL_MS = 50;
/**
 * A reader that takes nothing for this long is let go. Its browser rejoins
 * with `after=<seq>` and loses nothing; waiting on it forever would keep a
 * queue and a poll loop alive for a connection nobody is reading.
 */
const STREAM_STALLED_READER_MS = 120_000;

export function createRunStreamBody(
  state: RuntimeState,
  runId: string,
  afterSeq: number,
  options: { queueBytes?: number; stalledReaderMs?: number } = {},
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const queueBytes = options.queueBytes ?? STREAM_QUEUE_BYTES;
  const stalledReaderMs = options.stalledReaderMs ?? STREAM_STALLED_READER_MS;
  let cursor = afterSeq;
  let bytePosition = 0;
  // Set when the reader goes away, so the loop below ends instead of reading
  // the rest of the log for nobody.
  let cancelled = false;
  const assembler = new LineAssembler();
  // One decoder for the life of the stream: a read boundary can land inside
  // a multi-byte UTF-8 character (the log is full of Japanese text), and
  // per-read `toString("utf8")` would corrupt both halves into U+FFFD.
  const utf8 = new StringDecoder("utf8");
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const path = backgroundRunEventPath(state, runId);
      // Waits until the reader has taken enough for the next event to be
      // queued. False when the reader left or stopped taking anything.
      const roomForMore = async (): Promise<boolean> => {
        const since = Date.now();
        while (!cancelled && (controller.desiredSize ?? 0) <= 0) {
          if (Date.now() - since >= stalledReaderMs) return false;
          await sleep(STREAM_ROOM_POLL_MS);
        }
        return !cancelled;
      };
      try {
        // One loop for catch-up and tail. The backlog on disk is drained from
        // offset 0 before the first poll sleep, so a rejoining client still
        // gets it immediately; after that each iteration reads only the newly
        // appended bytes. Either way the file is read a bounded piece at a
        // time (`EVENT_LOG_READ_BYTES`), never as one buffer: a rejoin on a
        // 460 MB log used to allocate the whole file three times over.
        //
        // A line is only ever consumed once it is COMPLETE (terminated by a
        // newline). An attach that catches the log mid-append sees the
        // partial line, keeps it in the assembler, and finishes it from the
        // bytes the next read returns — never by re-reading the same bytes.
        // (The previous implementation rewound `bytePosition` to before the
        // partial line while also keeping it buffered, so the line's head
        // was read twice, the merged line failed to parse, and the event was
        // silently lost to that viewer — a shared-thread follower attaching
        // mid-run randomly missing a tool result or text chunk.)
        let lastActivityAt = Date.now();
        let terminalTailPolls = 0;
        read: for (;;) {
          if (cancelled) break;
          const latest = await readBackgroundRun(state, runId);
          if (!latest) break;
          // The next piece is read only once the reader has room for it.
          if (!(await roomForMore())) break;
          const bytes = await readNewBytesFromOffset(path, bytePosition);
          if (bytes.length > 0) {
            lastActivityAt = Date.now();
            bytePosition += bytes.length;
            for (const line of assembler.push(utf8.write(bytes))) {
              if (!line) continue;
              let payload: string | null = null;
              try {
                const parsed = JSON.parse(line) as BackgroundRunEvent;
                if (typeof parsed?.seq !== "number") continue;
                if (parsed.seq <= cursor) continue;
                payload = retrimStoredEvent(parsed).payload;
                cursor = parsed.seq;
              } catch {
                // A complete line that doesn't parse is permanent damage
                // (torn by a crashed writer) — skip it, don't fail the read.
                continue;
              }
              if (typeof payload !== "string") continue;
              // One piece can hold many events; each waits its turn too.
              if (!(await roomForMore())) break read;
              controller.enqueue(encoder.encode(payload));
            }
            // A full piece means more is waiting on disk: read on, no pause.
            if (bytes.length >= EVENT_LOG_READ_BYTES) continue;
          } else if (Date.now() - lastActivityAt >= STREAM_HEARTBEAT_MS) {
            // SSE comment — every parser downstream (control-plane approval
            // scraper, browser chunk parser) skips `:`-prefixed lines.
            controller.enqueue(encoder.encode(": ping\n\n"));
            lastActivityAt = Date.now();
          }
          if (isTerminalStatus(latest.status) && bytes.length === 0) {
            // Give a still-partial trailing line a few polls to complete
            // (its append is usually a beat behind the status flip), then
            // stop waiting — the writer is gone.
            if (!assembler.hasPending) break;
            terminalTailPolls += 1;
            if (terminalTailPolls > STREAM_TERMINAL_TAIL_GRACE_POLLS) break;
          } else {
            terminalTailPolls = 0;
          }
          await sleep(STREAM_REPLAY_POLL_MS);
        }
      } catch (error) {
        if (!cancelled) {
          const msg = errorMessage(error);
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ type: "error", error: msg })}\n\n`),
          );
        }
      } finally {
        // A reader that left has already closed the stream from its side.
        if (!cancelled) controller.close();
      }
    },
    cancel() {
      cancelled = true;
    },
  }, {
    highWaterMark: queueBytes,
    size: (chunk) => chunk.byteLength,
  });
}

/**
 * The bytes of a file from `offset`, at most `maxBytes` of them; empty when
 * there is nothing new or no file. A caller that gets a full piece asks again.
 */
export async function readNewBytesFromOffset(
  path: string,
  offset: number,
  maxBytes: number = EVENT_LOG_READ_BYTES,
): Promise<Buffer> {
  const empty = Buffer.alloc(0);
  let size: number;
  try {
    size = (await stat(path)).size;
  } catch {
    return empty;
  }
  if (size <= offset) return empty;
  const length = Math.min(size - offset, maxBytes);
  const handle = await open(path, "r");
  try {
    const buf = Buffer.alloc(length);
    // A read may legally return fewer bytes than asked for — trusting the
    // requested length would hand zero-filled garbage to the line parser.
    const { bytesRead } = await handle.read(buf, 0, length, offset);
    return bytesRead === length ? buf : buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}
