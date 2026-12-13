/**
 * Stale-span sweeper for the observability domain.
 *
 * **Why this exists.** Mastra persists traces as an append-only `span_events`
 * table (in DuckDB for this runtime). A trace is considered "Running" by
 * Studio when its root span has a `start` event but no `end` event. If the
 * runtime crashes, the host VM is hard-killed, or an OOM-killer fires
 * before the `SPAN_ENDED` event reaches the exporter buffer, those spans
 * leak forever and the Studio "Traces" list fills with phantom Running
 * rows.
 *
 * The graceful-shutdown handler in `server.ts` covers the common case
 * (SIGTERM during a redeploy). This sweeper covers everything else: hard
 * kills, kernel OOM, crashes mid-flush, and any historical residue from
 * earlier deployments that predate the shutdown handler.
 *
 * **Strategy.** Every `MASTRA_OBSERVABILITY_SWEEPER_MS` (default 30 min) we
 * list root spans with `status: RUNNING` that started before the cutoff, then
 * append a synthetic `end` event for each via `batchCreateSpans` carrying
 * `error: { message: "abandoned: ...", id: "ABANDONED" }`. After
 * reconstruction the trace shows up as ERROR with the abandoned reason
 * instead of Running.
 *
 * **The cutoff is this process's start.** Every cause above kills the
 * process that would have ended the span, so a root that started before this
 * process did can never end, and is closed at the next tick (the startup tick
 * right after a crash). A root this process started belongs to a run that may
 * still be going: an Agent Manager waiting on several two-hour hand-offs runs
 * for eight hours (2026-11-23). Those are closed only past
 * `MASTRA_OBSERVABILITY_SWEEPER_THRESHOLD_MS` (default 24 hours), the backstop
 * for a span core never ended inside a live process.
 *
 * Until 0.312.0 the cutoff was one hour for every root, live or not. Each run
 * longer than that was marked abandoned mid-run, and the mark outlived the
 * run's real end: reconstruction takes the newest NON-NULL `error`, so a
 * successful end (error null) never replaces it. On one busy computer every closing of
 * the week before 2026-11-24 (7 of 7) was a run still going; none was a crash.
 * `clearSupersededAbandonedEnds` removes those marks: an abandoned `end` is
 * wrong whenever the same span has a real `end` too.
 *
 * Notes:
 *  - We close only ROOT spans. `listTraces` already filters to roots, and
 *    closing the root is what flips the Studio list view. Open child spans
 *    inside the trace remain visible in the detail view; if that turns out
 *    to matter we can extend the sweeper with a `getTrace` follow-up later.
 *  - DuckDB does NOT implement `updateSpan` / `batchUpdateSpans` (the base
 *    interface throws). The supported event-sourced path is to call
 *    `batchCreateSpans` with the same span ids and a populated `endedAt` +
 *    `error`; the writer appends an `end` row and reconstruction picks it
 *    up via `arg_max`. The duplicate `start` row this also appends is
 *    harmless.
 */

import type { BatchCreateSpansArgs } from "@mastra/core/storage";
import type { DuckDBConnection } from "@mastra/duckdb";

import type { RuntimeState } from "./agents.js";
import { listStaleRunningRoots, type StaleRootSpan } from "./observability-live-list.js";

export type { StaleRootSpan };

const DEFAULT_SWEEPER_INTERVAL_MS = 30 * 60_000;
const DEFAULT_SWEEPER_THRESHOLD_MS = 24 * 60 * 60_000;
const DEFAULT_SWEEPER_BATCH = 100;
const ABANDONED_ERROR_ID = "ABANDONED";
const ABANDONED_ERROR_MESSAGE_DEFAULT =
  "abandoned: runtime never emitted SPAN_ENDED (process crash / hard kill / pre-shutdown-handler residue)";

/**
 * Minimal slice of `ObservabilityStorage` the sweeper actually depends on.
 * Keeping this interface narrow lets `sweepStaleRootSpans` accept a hand-
 * rolled fake in tests instead of standing up a real DuckDB store.
 *
 * Note what is NOT here any more: `listTraces`. Reading the cohort through the
 * stock reconstruction is what broke this sweeper — see `listStaleRoots`.
 */
export type SweeperStorage = {
  batchCreateSpans(args: BatchCreateSpansArgs): Promise<void>;
};

/**
 * Supplies the stale cohort. Injected rather than called directly so the
 * sweeper stays unit-testable without a DuckDB file, and so the payload-free
 * query lives with the other reconstruction SQL.
 */
export type StaleRootLister = (input: {
  cutoff: Date;
  limit: number;
}) => Promise<StaleRootSpan[]>;

export type SweeperConfig = {
  enabled: boolean;
  intervalMs: number;
  thresholdMs: number;
  batch: number;
};

export type SweeperTickResult = {
  scanned: number;
  closed: number;
  cutoff: Date;
};

/**
 * Read sweeper config from env. Anything malformed falls back to the
 * defaults — operators set these via runtime secrets, and we'd rather keep
 * sweeping with sane defaults than refuse to start.
 */
export function readSweeperConfig(env: NodeJS.ProcessEnv = process.env): SweeperConfig {
  const enabled = parseBool(env.MASTRA_OBSERVABILITY_SWEEPER_ENABLED, true);
  const intervalMs = parsePositiveInt(
    env.MASTRA_OBSERVABILITY_SWEEPER_MS,
    DEFAULT_SWEEPER_INTERVAL_MS,
    30_000,
  );
  const thresholdMs = parsePositiveInt(
    env.MASTRA_OBSERVABILITY_SWEEPER_THRESHOLD_MS,
    DEFAULT_SWEEPER_THRESHOLD_MS,
    60_000,
  );
  const batch = parsePositiveInt(
    env.MASTRA_OBSERVABILITY_SWEEPER_BATCH,
    DEFAULT_SWEEPER_BATCH,
    1,
  );
  return { enabled, intervalMs, thresholdMs, batch };
}

/**
 * One sweeper pass. Lists root spans that are still RUNNING and started before
 * the cutoff, then appends a synthetic abandoned-end event for each via
 * `batchCreateSpans`.
 *
 * The cutoff is the later of `processStartedAt` and `now - thresholdMs`: a
 * root from before this process started can no longer end, and one this
 * process started is given the full threshold (see the header).
 *
 * Returns `{ scanned, closed, cutoff }` so the timer wrapper can log a
 * single structured line per tick instead of one per closed span.
 */
export async function sweepStaleRootSpans(input: {
  listStaleRoots: StaleRootLister;
  storage: SweeperStorage;
  now?: Date;
  /** When this process started; every root from before it is closed. */
  processStartedAt: Date;
  thresholdMs: number;
  batch: number;
  errorMessage?: string;
}): Promise<SweeperTickResult> {
  const { listStaleRoots, storage, thresholdMs, batch } = input;
  const now = input.now ?? new Date();
  const cutoff = new Date(Math.max(input.processStartedAt.getTime(), now.getTime() - thresholdMs));
  const errorMessage = input.errorMessage ?? ABANDONED_ERROR_MESSAGE_DEFAULT;

  const stale = await listStaleRoots({ cutoff, limit: batch });
  if (stale.length === 0) {
    return { scanned: 0, closed: 0, cutoff };
  }

  // Build the synthetic close events. `parentSpanId` is unconditionally null:
  // the cohort query selects roots by `parentSpanId IS NULL`, so there is no
  // other possibility to carry through.
  const records = stale.map((span) => ({
    traceId: span.traceId,
    spanId: span.spanId,
    parentSpanId: null,
    // `name`/`spanType`/`isEvent` are typed non-null on the writer but the
    // schema declares all three nullable (`name VARCHAR`, `spanType VARCHAR`,
    // `isEvent BOOLEAN`), and reconstruction skips nulls via
    // `arg_max(...) FILTER (WHERE ... IS NOT NULL)`. Pass the real value
    // through, null included — that is what the previous implementation did,
    // and substituting a placeholder would put a fabricated name on a span
    // that legitimately has none. Hence one narrow cast rather than invented
    // data; `spanType` additionally needs it because the writer wants the
    // SpanType union where the column is a plain VARCHAR.
    name: span.name,
    spanType: span.spanType,
    isEvent: span.isEvent,
    startedAt: span.startedAt,
    endedAt: now,
    error: {
      id: ABANDONED_ERROR_ID,
      message: errorMessage,
      domain: "OBSERVABILITY",
      category: "ABANDONED",
    },
  })) as unknown as BatchCreateSpansArgs["records"];

  await storage.batchCreateSpans({ records });

  return { scanned: stale.length, closed: stale.length, cutoff };
}

/**
 * Delete abandoned marks that a real end has since contradicted, and return
 * how many went.
 *
 * The sweeper's mark is an `end` row on a root span whose `error.id` is
 * `ABANDONED`. When the same span also has an `end` row that is not one of
 * ours, the run did end, so the mark is false. Reconstruction cannot recover
 * from it alone: both the stock trace view and the live list read the newest
 * NON-NULL error (or "any error at all"), so a successful end, whose error is
 * null, never displaces the mark. Deleting the row is the only fix that every
 * reader sees, the detail view included. A real failure that ended after the
 * mark keeps its own error, since its row stays.
 *
 * The duplicate `start` row the sweeper also wrote stays: it carries the
 * span's original start time and nothing else, which reconstruction ignores.
 * Too few rows go for the compaction memo to matter, so it is left alone.
 *
 * Runs over the whole hot store on every tick, so marks written before
 * 0.312.0 are cleared too. Both sides read only ROOT `end` rows (one or two
 * per trace, never one per span) and no payload column but the small
 * `error`; marks already archived to Parquet stay as they were.
 */
export async function clearSupersededAbandonedEnds(db: DuckDBConnection): Promise<number> {
  const rows = await db.query<{ traceId: string }>(
    `DELETE FROM span_events
     WHERE eventType = 'end'
       AND parentSpanId IS NULL
       AND error IS NOT NULL
       AND json_extract_string(error, '$.id') = ?
       AND EXISTS (
         SELECT 1 FROM span_events AS real_end
         WHERE real_end.traceId = span_events.traceId
           AND real_end.spanId = span_events.spanId
           AND real_end.eventType = 'end'
           AND real_end.parentSpanId IS NULL
           AND (real_end.error IS NULL
             OR coalesce(json_extract_string(real_end.error, '$.id'), '') <> ?)
       )
     RETURNING traceId`,
    [ABANDONED_ERROR_ID, ABANDONED_ERROR_ID],
  );
  return rows.length;
}

/**
 * Start the periodic sweeper. Returns the timer handle so the caller can
 * `clearInterval` it on shutdown (we want shutdown to be fast — no sense
 * letting a sweeper tick fire while the process is teardown-bound).
 *
 * The timer is `unref`ed so it never holds the event loop open; a Node
 * process with no other pending work should still exit cleanly.
 *
 * Resolves to `null` when `config.enabled` is false (operator opt-out via
 * `MASTRA_OBSERVABILITY_SWEEPER_ENABLED=0`).
 */
export function startObservabilitySweeper(
  state: RuntimeState,
  config: SweeperConfig = readSweeperConfig(),
): NodeJS.Timeout | null {
  if (!config.enabled) {
    log("info", "sweeper disabled", { reason: "config.enabled=false" });
    return null;
  }

  // The process, not this module: everything this process runs starts after it.
  const processStartedAt = new Date(Date.now() - process.uptime() * 1000);

  const tick = async (): Promise<void> => {
    const storage = await state.storage
      .getStore("observability")
      .catch((error: unknown) => {
        log("warn", "sweeper getStore failed", { error: errorString(error) });
        return undefined;
      });
    if (!storage) {
      // Observability storage isn't configured (e.g. a tenant running on a
      // LibSQL-only setup). Sweeping is a no-op in that case; we tick on
      // so a later config change activates us without a restart.
      return;
    }
    try {
      const cleared = await clearSupersededAbandonedEnds(state.observabilityDb);
      if (cleared > 0) {
        log("warn", "sweeper cleared abandoned marks on runs that ended", { cleared });
      }
    } catch (error) {
      log("warn", "sweeper repair failed", { error: errorString(error) });
    }
    try {
      const result = await sweepStaleRootSpans({
        // Payload-free by construction. The stock `listTraces` this replaces
        // aggregated all nine JSON payload columns with `arg_max`, none of
        // which the sweeper reads — on a 2.1 GB store that could not complete
        // inside the 512 MiB serving budget, so every tick failed and
        // retention silently stopped running (2026-08-23).
        listStaleRoots: ({ cutoff, limit }) =>
          listStaleRunningRoots(state.observabilityDb, { cutoff, limit }),
        storage,
        processStartedAt,
        thresholdMs: config.thresholdMs,
        batch: config.batch,
      });
      if (result.closed > 0) {
        log("warn", "sweeper closed stale spans", {
          closed: result.closed,
          scanned: result.scanned,
          cutoff: result.cutoff.toISOString(),
          processStartedAt: processStartedAt.toISOString(),
          thresholdMs: config.thresholdMs,
        });
      }
    } catch (error) {
      log("warn", "sweeper tick failed", { error: errorString(error) });
    }
  };

  // Fire-and-forget a startup tick so we don't have to wait the full
  // interval before cleaning historical residue on a fresh boot.
  void tick();
  const timer = setInterval(() => {
    void tick();
  }, config.intervalMs);
  timer.unref?.();
  log("info", "sweeper started", {
    processStartedAt: processStartedAt.toISOString(),
    intervalMs: config.intervalMs,
    thresholdMs: config.thresholdMs,
    batch: config.batch,
  });
  return timer;
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return /^(1|true|yes|on)$/i.test(value);
}

function parsePositiveInt(
  value: string | undefined,
  fallback: number,
  min: number,
): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < min) return fallback;
  return parsed;
}

function errorString(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function log(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown>): void {
  const stream = level === "error" ? "error" : "log";
  console[stream](JSON.stringify({ level, msg: `observability-sweeper: ${msg}`, ...extra }));
}
