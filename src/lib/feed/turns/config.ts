/**
 * Timings of the group turn engine (docs/plans/robust-group-chat.md, "Turn
 * lifecycle"). Kept free of `server-only` so the dispatcher's tests can read
 * them.
 */

/** How long a turn may go without a frame or heartbeat before the dispatcher probes it. */
export const TURN_LEASE_SECONDS = 120;

/** How long a dispatcher holds a claimed turn while it delivers or probes it. */
export const TURN_CLAIM_SECONDS = 120;

/**
 * Running turns per tenant before new starts wait in Postgres. Below the
 * agent computer's own background-run capacity (docs/runtime-scaling.md), so
 * a busy box queues turns here instead of failing them after its slot wait.
 */
export const TURN_TENANT_CAP = 4;

/** Turns one dispatcher pass delivers. */
export const TURN_DISPATCH_BATCH = 20;

/** Lease-expired turns one sweep probes. */
export const TURN_PROBE_BATCH = 20;

/**
 * Start deliveries before a turn fails visibly. With the 15 s base backoff
 * doubling to a 300 s cap, that is about eight minutes: long enough for a
 * sleeping agent computer to wake or an image update to finish.
 */
export const TURN_MAX_DELIVERY_ATTEMPTS = 6;
export const TURN_DELIVERY_RETRY_SECONDS = 15;

/** Lost runs restarted before a turn fails visibly (so up to three runs in all). */
export const TURN_MAX_REDELIVERIES = 2;

/** One delivery POST, including a cold start of the agent computer. */
export const TURN_DELIVERY_TIMEOUT_MS = 90_000;

/** One "is this run alive?" probe. */
export const TURN_PROBE_TIMEOUT_MS = 10_000;

/** Events are a catch-up log; a client further behind than this reloads the group. */
export const FEED_EVENT_RETENTION_DAYS = 7;
