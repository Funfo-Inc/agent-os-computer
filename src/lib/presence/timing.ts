/**
 * Presence cadence (docs/plans/member-online-presence.md, "Presence rules").
 * Client-safe: shared by the shell's heartbeat publisher and the org chart's
 * snapshot poll.
 *
 * The online window itself (90 s) lives in SQL — `member_presence_snapshot`
 * compares against the database clock so client skew can't move it. The
 * numbers here are sized around it: a 30 s heartbeat survives two missed
 * beats inside the window, and a 15 s poll means other viewers see a closed
 * tab go offline within roughly 90 + 15 seconds of its last accepted beat.
 */

export const PRESENCE_HEARTBEAT_INTERVAL_MS = 30_000;
export const PRESENCE_SNAPSHOT_POLL_MS = 15_000;
/** A snapshot this old without a successful re-read is "unknown", not a fact. */
export const PRESENCE_SNAPSHOT_FRESH_MS = 45_000;
export const PRESENCE_REQUEST_TIMEOUT_MS = 10_000;

const BACKOFF_BASE_MS = 5_000;
export const PRESENCE_MAX_BACKOFF_MS = 60_000;

/**
 * Delay before retry number `attempt` (1-based) after a transient failure:
 * 5 s, 10 s, 20 s, 40 s, then 60 s. The first retries are quicker than the
 * heartbeat interval on purpose — one dropped beat shouldn't cost a member
 * their dot. A server `Retry-After` stretches it, never past the cap.
 */
export function presenceBackoffMs(attempt: number, retryAfterMs = 0): number {
  const exponential = BACKOFF_BASE_MS * 2 ** Math.max(0, attempt - 1);
  return Math.min(PRESENCE_MAX_BACKOFF_MS, Math.max(exponential, retryAfterMs));
}

/** Parse a `Retry-After` header given in seconds; anything else is ignored. */
export function retryAfterMs(header: string | null): number {
  if (!header) return 0;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0;
}

/**
 * A fetch signal that also gives up after `ms`. Presence requests must never
 * hang a slot the next beat needs.
 */
export function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  if (!signal) return timeout;
  if (typeof AbortSignal.any === "function") return AbortSignal.any([signal, timeout]);
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted || timeout.aborted) controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  timeout.addEventListener("abort", abort, { once: true });
  return controller.signal;
}
