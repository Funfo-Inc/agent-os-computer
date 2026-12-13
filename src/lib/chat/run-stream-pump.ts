import { onConnectionWake } from "@/lib/browser/connection-wake";
import type { RunFold } from "@/lib/chat/run-fold";
import type { RunCatchUp, RunStreamReconnect } from "@/lib/chat/run-stream-reconnect";

/**
 * The runtime writes `: ping` into a run's stream after 20 s without an event
 * (`STREAM_HEARTBEAT_MS` in apps/mastra-runtime/src/background-runs-store.ts),
 * so a working connection is never silent for much longer than that.
 */
export const RUN_STREAM_QUIET_AFTER_WAKE_MS = 25_000;

const STALLED = Symbol("stream-stalled");

/**
 * A replayed backlog has arrived once the stream goes this quiet after its
 * first bytes: the log is written out in one burst, and what follows is live.
 */
export const RUN_REPLAY_SETTLE_MS = 100;

/**
 * A held replay shows up after this long even if the stream never went quiet
 * (a reply streaming without pause right behind the backlog).
 */
export const RUN_REPLAY_HOLD_MAX_MS = 1_500;

/**
 * Holds a replay back from the caller so it paints in one step instead of
 * re-typing the reply from the cursor. The fold still applies every line at
 * once; only the caller's `onLines` (its commit trigger) waits — until the
 * stream settles (`RUN_REPLAY_SETTLE_MS`), `RUN_REPLAY_HOLD_MAX_MS` passes,
 * or the segment ends. Only the fallback paths use it: a resume normally
 * catches up from a snapshot and has no backlog to replay.
 */
function createReplayHold(onLines: ((lines: string) => void) | undefined) {
  let holding = false;
  let sawBytes = false;
  let held = "";
  let capTimer: ReturnType<typeof setTimeout> | undefined;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    clearTimeout(capTimer);
    clearTimeout(settleTimer);
    holding = false;
    held = "";
  };
  const release = () => {
    const lines = holding ? held : "";
    cancel();
    if (lines) onLines?.(lines);
  };
  return {
    start() {
      cancel();
      holding = true;
      sawBytes = false;
      capTimer = setTimeout(release, RUN_REPLAY_HOLD_MAX_MS);
    },
    lines(lines: string) {
      if (holding) held += lines;
      else onLines?.(lines);
    },
    /** Before a read: one still pending this long after bytes began means the backlog is in. */
    reading() {
      if (holding && sawBytes) settleTimer = setTimeout(release, RUN_REPLAY_SETTLE_MS);
    },
    read() {
      clearTimeout(settleTimer);
      sawBytes = true;
    },
    release,
    cancel,
  };
}

/**
 * Detects a dead connection under a stream: no bytes for `stallTimeoutMs`,
 * or a wake (sleep, back to the tab, network back) on a connection that has
 * been quiet longer than the runtime's ping interval. The timer alone is not
 * enough — it doesn't count time asleep, so after a Mac wakes it is still far
 * from firing while the socket under it died with the network.
 */
function createStallWatch(stallTimeoutMs: number | undefined) {
  let lastByteAt = Date.now();
  let stall: (() => void) | null = null;
  const stopWake = stallTimeoutMs
    ? onConnectionWake(() => {
        if (Date.now() - lastByteAt > RUN_STREAM_QUIET_AFTER_WAKE_MS) stall?.();
      })
    : () => {};
  return {
    /** A new segment's connection gets the full window. */
    segment() {
      lastByteAt = Date.now();
    },
    async read(
      reader: ReadableStreamDefaultReader<Uint8Array>,
    ): Promise<ReadableStreamReadResult<Uint8Array> | typeof STALLED> {
      if (!stallTimeoutMs) return reader.read();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = await Promise.race([
          reader.read(),
          new Promise<typeof STALLED>((resolve) => {
            stall = () => resolve(STALLED);
            timer = setTimeout(stall, stallTimeoutMs);
          }),
        ]);
        if (result !== STALLED) lastByteAt = Date.now();
        return result;
      } finally {
        stall = null;
        clearTimeout(timer);
      }
    },
    stop: stopWake,
  };
}

/**
 * Pumps a durable run's stream into its fold, resuming at the fold's cursor
 * through `reconnect` whenever a segment ends, until `reconnect` reports the
 * run over (or `signal` aborts). The one transport loop behind the chat
 * thread and the Project Manager dock, so a resume behaves the same in both.
 *
 * A resume that comes with a snapshot (`catchUp`, after a drop) jumps the
 * fold to it and reports it through `onCatchUp`, so the viewer coming back
 * sees the reply as it stands in one paint. A drop resumed without one
 * replays from the cursor, held back until it has arrived (see
 * `createReplayHold`) so it still paints in one step.
 *
 * Ordering, dedupe, and lifecycle stay in the fold; this owns reading,
 * stall/wake detection, and resuming. Without `reconnect` it reads the one
 * body and rethrows a read error after `onSegmentEnd`, as callers expect.
 * The caller finalizes the fold afterwards — unless `signal` aborted.
 */
export async function pumpRunStream(input: {
  body: ReadableStream<Uint8Array>;
  fold: RunFold;
  signal?: AbortSignal;
  reconnect?: RunStreamReconnect;
  /** Resume when no bytes (heartbeats included) arrive for this long. Needs `reconnect`. */
  stallTimeoutMs?: number;
  /** After whole lines reached the fold (not while it is frozen on a gap). */
  onLines?: (lines: string) => void;
  /** After each segment ends, before resuming — the place to commit. */
  onSegmentEnd?: () => void;
  /**
   * After the fold jumped to a resume's snapshot — the place to commit. When
   * the run ended while away the pump returns right after, so a commit
   * deferred by a tick lands together with the caller's finalize.
   */
  onCatchUp?: (catchUp: RunCatchUp) => void;
  /**
   * `body` replays the run from its first event (a rejoin whose snapshot
   * failed): hold it back until it has arrived, like a fallback resume.
   */
  holdReplay?: boolean;
}): Promise<void> {
  const { fold, signal, reconnect } = input;
  const watch = createStallWatch(reconnect ? input.stallTimeoutMs : undefined);
  const hold = createReplayHold(input.onLines);
  let buffer = "";
  let body: ReadableStream<Uint8Array> | null = input.body;
  let holdSegment = Boolean(input.holdReplay);
  // Cursor of the last seq-gap resume, so a gap that survives its own retry
  // (the event is truly absent from the log) is accepted instead of
  // resuming forever.
  let lastGapCursor = -1;
  try {
    while (body) {
      const reader = body.getReader();
      const decoder = new TextDecoder();
      body = null;
      watch.segment();
      if (holdSegment) hold.start();
      holdSegment = false;
      let dropped = false;
      let gapped = false;
      try {
        for (;;) {
          if (signal?.aborted) {
            await reader.cancel().catch(() => undefined);
            break;
          }
          hold.reading();
          const result = await watch.read(reader);
          hold.read();
          if (result === STALLED) {
            dropped = true;
            await reader.cancel().catch(() => undefined);
            break;
          }
          if (result.done) break;
          buffer += decoder.decode(result.value, { stream: true });
          const splitAt = buffer.lastIndexOf("\n");
          if (splitAt === -1) continue;
          const lines = buffer.slice(0, splitAt + 1);
          buffer = buffer.slice(splitAt + 1);
          fold.applyChunk(lines);
          if (fold.hasSeqGap()) {
            // The transport skipped an event. Everything past the hole was
            // swallowed by the fold; resume at the cursor to replay it.
            gapped = true;
            await reader.cancel().catch(() => undefined);
            break;
          }
          hold.lines(lines);
        }
      } catch (err) {
        if (signal?.aborted) return;
        // Without a reconnect the caller owns error handling.
        if (!reconnect) {
          hold.release();
          input.onSegmentEnd?.();
          throw err;
        }
        dropped = true;
      }
      if (signal?.aborted) return;
      if (dropped || gapped) {
        // Disconnected mid-event (or frozen on a gap): discard the partial
        // tail. The cursor resume replays the truncated event in full, so
        // applying a fragment here could only double-apply or corrupt it.
        buffer = "";
      } else {
        const rest = buffer + decoder.decode();
        buffer = "";
        fold.applyChunk(rest);
        gapped = fold.hasSeqGap();
        if (rest && !gapped) hold.lines(rest);
      }
      hold.release();
      input.onSegmentEnd?.();
      if (!reconnect) return;
      if (gapped) {
        const cursor = fold.lastAppliedSeq();
        // A second gap at the same cursor means the retry already replayed
        // this range and the event is permanently missing — tell the fold to
        // accept it rather than freeze again.
        fold.resumeAfterSeqGap({ tolerate: cursor === lastGapCursor });
        lastGapCursor = cursor;
        body = (await reconnect(cursor, "gap"))?.body ?? null;
        continue;
      }
      // Also consulted on a CLEAN close: the proxy shutting down at its
      // maxDuration ends the stream without the run being over, and
      // finalizing then would freeze the turn mid-answer. `reconnect`
      // returns null once the run really is over.
      const resumed = await reconnect(fold.lastAppliedSeq(), dropped ? "drop" : "closed");
      if (signal?.aborted) {
        await resumed?.body?.cancel().catch(() => undefined);
        return;
      }
      body = resumed?.body ?? null;
      if (resumed?.catchUp && fold.reseed(resumed.catchUp.seed)) {
        lastGapCursor = -1;
        input.onCatchUp?.(resumed.catchUp);
      } else if (resumed?.replays) {
        // No snapshot to jump to: the stream replays what was missed.
        holdSegment = true;
      }
    }
  } finally {
    hold.cancel();
    watch.stop();
  }
}
