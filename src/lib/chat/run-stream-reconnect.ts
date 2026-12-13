import { browserOnline, sleepUntilWake } from "@/lib/browser/connection-wake";
import type { RunFoldSnapshot } from "@/lib/chat/run-fold";

/**
 * Why a run's stream segment ended, as the resume path needs to know it:
 *   - `drop`: the connection failed or went silent (an error, a stall, a
 *     Mac asleep) — the log may hold events this client never saw.
 *   - `closed`: the server ended the stream cleanly. The runtime only does
 *     that once the run is over and its log drained, or the proxy reached
 *     its time limit mid-run.
 *   - `gap`: the transport skipped an event (see `strictSeq` in run-fold).
 */
export type RunStreamEndReason = "drop" | "closed" | "gap";

/**
 * The server's fold of a run so far (`/api/chat/runs/<id>/snapshot`, see
 * `fetchRunSnapshot`), rows already in this client's display strings.
 */
export type RunCatchUp = {
  seed: RunFoldSnapshot;
  /** The last event the seed covers; the stream resumes after it. */
  lastSeq: number;
  /** The run's status when the snapshot was taken (`succeeded`, `running`, …). */
  status?: string | null;
};

/**
 * A resumed stream. After a drop it usually comes with `catchUp`: the
 * caller jumps its fold to that snapshot (`RunFold.reseed`) — everything
 * missed paints at once — and `body` starts after the snapshot's cursor.
 * Without `catchUp`, `body` replays from the cursor the caller passed. A null
 * `body` with `catchUp` means the run ended while the viewer was away: the
 * snapshot is the whole reply, and the turn finalizes on it.
 */
export type RunStreamResume = {
  body: ReadableStream<Uint8Array> | null;
  catchUp?: RunCatchUp | null;
  /**
   * `body` re-sends events the viewer missed (a drop that could not catch up
   * from a snapshot): the caller holds them back to paint in one step.
   */
  replays?: boolean;
};

/**
 * Resumes a run's stream at a cursor, or returns null once the run is over
 * and the turn should finalize.
 */
export type RunStreamReconnect = (
  afterSeq: number,
  reason: RunStreamEndReason,
) => Promise<RunStreamResume | null>;

/** Longest wait between resume attempts. A wake cuts any wait short. */
export const RUN_RECONNECT_MAX_DELAY_MS = 30_000;

/**
 * Snapshot attempts per drop before falling back to replaying the log from
 * the cursor. Until then the reply stays as the viewer left it.
 */
export const RUN_CATCH_UP_ATTEMPTS = 3;

/**
 * A request sent over a socket that died while the machine slept can wait
 * forever for its response headers. Give up on it and try again.
 */
export const RUN_RECONNECT_HEADERS_TIMEOUT_MS = 20_000;

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

/** Fetch with a deadline on the headers only — a stream body may run for minutes. */
async function fetchWithHeadersTimeout(
  apiFetch: ApiFetch,
  path: string,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<Response> {
  const ctrl = new AbortController();
  const abort = () => ctrl.abort();
  // Stays attached after the headers arrive: leaving the thread must still
  // cancel the body.
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, timeoutMs);
  try {
    return await apiFetch(path, { cache: "no-store", signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function withJitter(ms: number): number {
  // Every viewer of a restarted server would otherwise retry in the same second.
  return Math.round(ms * (0.8 + Math.random() * 0.4));
}

/**
 * Builds the resume path for a durable run's stream (the chat thread and the
 * Project Manager dock both use it): whenever a segment ends, it checks
 * whether the run is still active and, if so, re-opens
 * `/api/chat/runs/<id>/stream?after=<seq>` so the turn continues exactly
 * where it left off — no duplicate text, no frozen reply.
 *
 * After a drop — the viewer slept the Mac, locked the phone, or left the tab
 * long enough for the connection to die — it first fetches the server's
 * snapshot through `catchUp`, so the caller jumps straight to the reply as it
 * stands (or to its end, when the run finished meanwhile) instead of
 * replaying everything it missed from the cursor. A failed snapshot is
 * retried with the same backoff, the reply staying as the viewer left it;
 * after `RUN_CATCH_UP_ATTEMPTS` the resume falls back to the replay.
 *
 * It keeps trying for as long as the run may be live. Offline, it waits for
 * the network instead of spending attempts on it (a Mac just out of sleep is
 * offline for its first seconds); otherwise it backs off to
 * `RUN_RECONNECT_MAX_DELAY_MS`, and any wake retries at once. It stops when
 * the run is over, access is gone (403/404), or `signal` aborts (the viewer
 * left). Giving up early is what used to strand a reply until a reload: the
 * turn was finalized from what had streamed, and nothing re-attached.
 */
export function createRunStreamReconnect({
  apiFetch,
  sessionId,
  runId,
  signal,
  catchUp,
  wait = sleepUntilWake,
  isOnline = browserOnline,
  headersTimeoutMs = RUN_RECONNECT_HEADERS_TIMEOUT_MS,
}: {
  apiFetch: ApiFetch;
  sessionId: string;
  runId: string;
  signal: AbortSignal;
  /** The run's snapshot, or null when it could not be fetched (see `fetchRunSnapshot`). */
  catchUp?: (signal: AbortSignal) => Promise<RunCatchUp | null>;
  /** Backoff wait; resolves early on a wake. Injected by tests. */
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  isOnline?: () => boolean;
  headersTimeoutMs?: number;
}): RunStreamReconnect {
  const streamPath = (afterSeq: number) =>
    `/api/chat/runs/${encodeURIComponent(runId)}/stream?after=${encodeURIComponent(String(afterSeq))}`;
  const openStream = async (afterSeq: number) => {
    const res = await fetchWithHeadersTimeout(apiFetch, streamPath(afterSeq), signal, headersTimeoutMs);
    return res.ok && res.body ? res.body : null;
  };
  // A run that ended while the connection was down still has the rest of its
  // log on the runtime. Catch up on it (or replay it) once; the resumed
  // stream's own clean close then finalizes the turn.
  let replayedEndedRun = false;

  return async (afterSeq, reason) => {
    // A seq gap means the durable log holds events this client never
    // applied — the run may have finished meanwhile (and left the ACTIVE runs
    // index), but the stream endpoint still serves the log for ended runs.
    // Open it directly; on failure, fall through to the loop below. The
    // replay is only the hole, so no snapshot.
    if (reason === "gap" && !signal.aborted) {
      try {
        const body = await openStream(afterSeq);
        if (body) return { body };
      } catch {
        if (signal.aborted) return null;
      }
    }
    // Only a drop can have missed much: a clean close left nothing unread.
    let catchUpsLeft = catchUp && reason === "drop" ? RUN_CATCH_UP_ATTEMPTS : 0;
    // Until a snapshot proves otherwise, a drop's resume replays what it missed.
    let replays = reason === "drop";
    let delayMs = 750;
    for (;;) {
      if (signal.aborted) return null;
      if (!isOnline()) {
        await wait(Infinity, signal);
        continue;
      }
      try {
        const runsRes = await fetchWithHeadersTimeout(
          apiFetch,
          `/api/chat/sessions/${encodeURIComponent(sessionId)}/runs`,
          signal,
          headersTimeoutMs,
        );
        if (runsRes.ok) {
          const body = (await runsRes.json()) as { runs?: Array<{ id: string }> };
          // The runs index lists ACTIVE runs only (reconciled against the
          // runtime), so the run vanishing from it means it ended.
          const live = Boolean(body.runs?.some((run) => run.id === runId));
          // A clean close already drained the log; a drop may have cut
          // the end of the reply off (it finished while the Mac slept).
          if (!live && (reason !== "drop" || replayedEndedRun)) return null;
          let retryCatchUp = false;
          if (catchUp && catchUpsLeft > 0) {
            catchUpsLeft -= 1;
            const snapshot = await catchUp(signal).catch(() => null);
            if (signal.aborted) return null;
            if (snapshot && snapshot.lastSeq > afterSeq) {
              if (!live) {
                // It ended while the viewer was away: the snapshot holds the
                // whole reply, so there is no tail left to open. Finalizing
                // on it paints the finished turn in one step.
                replayedEndedRun = true;
                return { body: null, catchUp: snapshot };
              }
              const stream = await openStream(snapshot.lastSeq);
              if (stream) return { body: stream, catchUp: snapshot };
              // Only the stream failed; catch up afresh on the next attempt.
              catchUpsLeft += 1;
              retryCatchUp = true;
            } else if (snapshot) {
              // Nothing was missed. An ended run is simply over; a live one
              // resumes at the cursor below.
              if (!live) return null;
              catchUpsLeft = 0;
              replays = false;
            } else {
              // Keep the reply as it was and try the snapshot again, unless
              // the run is over or the attempts are spent — then replay.
              retryCatchUp = live && catchUpsLeft > 0;
            }
          }
          if (!retryCatchUp) {
            if (!live) {
              const tail = await openStream(afterSeq);
              replayedEndedRun = true;
              return tail ? { body: tail, replays } : null;
            }
            const stream = await openStream(afterSeq);
            if (stream) return { body: stream, replays };
          }
        } else if (runsRes.status === 403 || runsRes.status === 404) {
          return null;
        }
      } catch {
        if (signal.aborted) return null;
      }
      await wait(withJitter(delayMs), signal);
      delayMs = Math.min(delayMs * 2, RUN_RECONNECT_MAX_DELAY_MS);
    }
  };
}
