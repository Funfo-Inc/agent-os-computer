/**
 * Serving-time recovery for the observability store.
 *
 * **Why.** The boot guard (observability-store-guard.ts) proves the store
 * opens BEFORE traffic; nothing covered a fatal DURING traffic. On 2026-08-31
 * one agent computer hit exactly that: a write transaction committed, its
 * autocheckpoint blew the 512 MiB budget, and DuckDB invalidated the whole
 * instance —
 *
 *     FATAL Error: Failed: database has been invalidated because of a
 *     previous fatal error. The database must be restarted prior to being
 *     used again.
 *
 * From that moment every trace query 500'd (the control plane shows a wrapped
 * 502) and every span/log write was silently dropped, while the runtime itself
 * stayed healthy — so nothing restarted it, and the store stayed dead for
 * hours until a human bounced the service. A fatal that only a restart can
 * clear, on a box that has no reason to restart, is an outage with no
 * recovery path.
 *
 * **Why reopening works here when the boot guard calls it a dead end.** The
 * guard's warning ("every reopen replays the same WAL and fails identically")
 * is about a WAL whose CHECKPOINT cannot fit the budget at all. The serving
 * fatal is usually different: the checkpoint failed under a buffer pool hot
 * with ingest, and a FRESH instance — empty pool, nothing pinned — folds the
 * same WAL fine at the same budget (verified during that post-mortem:
 * boots after this signature succeed at rung one).
 *
 * **Never two instances on one file.** The first version of this closed the
 * instance the moment a fatal arrived. `close()` waits for nothing: every
 * statement still running keeps the OLD native instance alive through its own
 * connection, and the very next statement lazily opened a SECOND instance on
 * the same file. Two DuckDB instances writing one file is undefined behaviour.
 * In a local repro every write reported success and 1.2M of 4.2M rows were
 * missing on disk; on one computer (2026-10-19 08:22 UTC) the process segfaulted
 * 160 ms into the reopen, taking every agent down with it, and the boot guard
 * then spent 2m40s failing to open the store before quarantining it. So a
 * reopen now gates new statements, waits for the ones already running, and
 * only then closes and re-creates. If they do not finish in time it gives up
 * WITHOUT closing: a dead store is degraded traces, a doubled one is an outage.
 *
 * **When a fresh instance cannot fold the store either.** That is the boot
 * guard's dead end, reached while serving: the store, not the pool, is the
 * problem, and every later attempt would spend a minute of IO and the whole
 * spill budget failing the same way. So the reopen quarantines the store on the
 * spot — the move the boot guard would make on the next restart, minus the
 * outage — and re-creates the schema on the empty file. If even that fails the
 * connection PARKS: statements fail fast instead of lazily opening an instance
 * that nothing capped, until a later (cooldown-bounded) reopen stands one up.
 *
 * **The mechanics this leans on.** `DuckDBConnection.close()` releases the
 * instance and resets its lazy-init state, so the next call re-creates the
 * instance from the file — the object's IDENTITY never changes. That matters
 * because the connection is captured by reference in two places
 * (`state.observabilityDb` and `ObservabilityStorageDuckDB` inside the
 * composite store); swapping in a new object would heal one and leave the
 * other pointing at the corpse. Settings (`memory_limit` etc.) are
 * instance-global and die with the instance, so every reopen MUST re-apply
 * them — a reborn instance without the cap is the unbounded-DuckDB OOM this
 * store spent August re-learning.
 *
 * **Retry discipline.** An op that failed with "database has been
 * invalidated" never ran — after a successful reopen it is retried once.
 * Any other fatal (the autocheckpoint failure itself arrives on a COMMIT
 * that IS durable) is rethrown after the reopen: re-running it could
 * double-write.
 */
import { AsyncLocalStorage } from "node:async_hooks";

import { DuckDBConnection } from "@mastra/duckdb";

import { quarantineObservabilityStore } from "./observability-store-guard.js";

/** Minimum ms between reopen attempts, successful or not. */
export const REOPEN_COOLDOWN_MS = 60_000;

/**
 * How long a reopen waits for the statements already running on the old
 * instance. A dead instance fails them fast; one still running after this is a
 * statement the reopen must not close under.
 */
export const REOPEN_DRAIN_TIMEOUT_MS = 30_000;

export type StoreFatalKind =
  /** The instance is dead and the op never ran — reopen, then retry once. */
  | "invalidated"
  /**
   * The instance hit a fatal ON this op (autocheckpoint failure, or any other
   * FATAL signature) — reopen so the NEXT op finds a live store, but rethrow:
   * the op's own effect is ambiguous (a failed autocheckpoint rides a COMMIT
   * that is already durable).
   */
  | "fatal";

/**
 * Thrown instead of running a statement while the store is parked: a reopen
 * closed the old instance but could not stand a new one up. The statement
 * never ran, so it classifies as `invalidated` — the next permitted reopen is
 * attempted, and the statement is retried once if that succeeds.
 */
export class ObservabilityStoreParkedError extends Error {
  constructor(reason: string) {
    super(`observability store is parked until the next reopen: ${reason}`);
    this.name = "ObservabilityStoreParkedError";
  }
}

/**
 * Classify an error from the observability connection. `null` means an
 * ordinary query error (bad SQL, out-of-memory on a scan, …) that leaves the
 * instance alive — those must NOT trigger a reopen, or a heavy Traces page
 * query would bounce the store under every legitimate OOM.
 *
 * Message matching is unavoidable here, unlike in the boot guard (which
 * escalates on ANY error because at boot every error means "cannot serve").
 * At serving time most errors are routine; only DuckDB's fatal markers mean
 * the instance is gone.
 */
export function classifyStoreFatal(error: unknown): StoreFatalKind | null {
  if (error instanceof ObservabilityStoreParkedError) return "invalidated";
  const message = error instanceof Error ? error.message : String(error);
  if (/database has been invalidated/i.test(message)) return "invalidated";
  if (/reopen the database instance to recover/i.test(message)) return "fatal";
  if (/\bFATAL Error\b/.test(message)) return "fatal";
  return null;
}

type GuardHooks = {
  /** Close + re-apply settings + checkpoint. Throwing means the reopen failed. */
  reopen: (cause: unknown) => Promise<void>;
  log?: (message: string) => void;
  cooldownMs?: number;
  /** Test seam. */
  now?: () => number;
};

/**
 * Orchestration only — what to do when an op fails, never how to talk to
 * DuckDB. Separated from the connection subclass so the retry/cooldown/
 * single-flight rules are testable with fakes; provoking a genuine
 * instance-fatal from a test is neither cheap nor deterministic.
 */
export class FatalReopenGuard {
  private readonly hooks: GuardHooks;
  private reopening: Promise<boolean> | null = null;
  private lastAttemptAt = Number.NEGATIVE_INFINITY;
  /** One cooldown refusal is news; one per span write is noise. */
  private refusalLogged = false;

  constructor(hooks: GuardHooks) {
    this.hooks = hooks;
  }

  async run<T>(op: () => Promise<T>): Promise<T> {
    try {
      return await op();
    } catch (error) {
      const kind = classifyStoreFatal(error);
      if (!kind) throw error;
      const reopened = await this.tryReopen(kind, error);
      if (!reopened || kind !== "invalidated") throw error;
      // One retry, and only one: if the store re-invalidates immediately the
      // failure propagates and the cooldown blocks the next reopen anyway.
      return await op();
    }
  }

  private log(message: string): void {
    this.hooks.log?.(`[observability-reopen] ${message}`);
  }

  private async tryReopen(kind: StoreFatalKind, cause: unknown): Promise<boolean> {
    // Join an attempt already in flight — concurrent failures are one fatal.
    if (this.reopening) return this.reopening;
    const now = this.hooks.now?.() ?? Date.now();
    const cooldownMs = this.hooks.cooldownMs ?? REOPEN_COOLDOWN_MS;
    if (now - this.lastAttemptAt < cooldownMs) {
      if (!this.refusalLogged) {
        this.refusalLogged = true;
        this.log(`store fatal again within cooldown; not reopening (${reasonOf(cause)})`);
      }
      return false;
    }
    this.lastAttemptAt = now;
    this.refusalLogged = false;
    const attempt = (async () => {
      this.log(`store fatal (${kind}): ${reasonOf(cause)}; reopening`);
      const started = Date.now();
      try {
        await this.hooks.reopen(cause);
        this.log(`store reopened in ${Date.now() - started}ms`);
        return true;
      } catch (error) {
        // Reported, not thrown: the caller's error is the one that matters,
        // and the cooldown already bounds how often this can be retried.
        this.log(`reopen failed: ${reasonOf(error)}`);
        return false;
      }
    })();
    this.reopening = attempt;
    try {
      return await attempt;
    } finally {
      this.reopening = null;
    }
  }
}

function reasonOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.split("\n")[0]!.slice(0, 300);
}

export type SelfHealingOptions = {
  /**
   * Re-applies the instance-global settings (`capObservabilityDb`) to the
   * reborn instance. Runs on every successful close+reopen, before the
   * proving CHECKPOINT.
   */
  reapplySettings: (db: DuckDBConnection) => Promise<void>;
  /**
   * Re-creates the domain's tables after a serving-time quarantine — the empty
   * replacement has none. Runs inside the reopen like `reapplySettings`, so its
   * statements bypass the gate the reopen holds.
   */
  rebuildSchema?: () => Promise<void>;
  log?: (message: string) => void;
  cooldownMs?: number;
  drainTimeoutMs?: number;
  now?: () => number;
};

type ConnectionConfig = NonNullable<ConstructorParameters<typeof DuckDBConnection>[0]> & {
  path: string;
};

type TransactionStatements = Parameters<DuckDBConnection["executeTransaction"]>[0];

/**
 * The serving observability connection: a `DuckDBConnection` whose query
 * surface heals instance-fatals in place. The observability domain of
 * @mastra/duckdb 1.13 reaches the store through `query`/`execute`/
 * `executeBatch`/`executeTransaction` (`pruneBatch` goes through `query`) and
 * never takes a raw `getConnection()`, so guarding those four covers ingest,
 * the sweeper, the archive lanes and the traces endpoints alike.
 */
export class SelfHealingDuckDBConnection extends DuckDBConnection {
  private readonly guard: FatalReopenGuard;
  private readonly dbPath: string;
  private readonly options: SelfHealingOptions;
  /** Marks the reopen's own statements, which must bypass the gate it holds. */
  private readonly reopenScope = new AsyncLocalStorage<true>();
  /** Held while a reopen replaces the instance; new statements wait on it. */
  private gate: Promise<void> | null = null;
  /** Statements running on the current instance. */
  private inFlight = 0;
  private onDrained: (() => void) | null = null;
  /** Why the store is parked, or null when it is serving. */
  private parked: string | null = null;
  /**
   * The file is the empty replacement a serving-time quarantine left, and its
   * tables have not been created yet.
   */
  private schemaPending = false;

  constructor(config: ConnectionConfig, options: SelfHealingOptions) {
    super(config);
    this.dbPath = config.path;
    this.options = options;
    this.guard = new FatalReopenGuard({
      log: options.log,
      cooldownMs: options.cooldownMs,
      now: options.now,
      reopen: () => this.replaceInstance(),
    });
  }

  override async query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
    timeoutMs?: number,
  ): Promise<T[]> {
    return this.run(() => super.query<T>(sql, params, timeoutMs));
  }

  override async execute(sql: string, params?: unknown[]): Promise<void> {
    return this.run(() => super.execute(sql, params));
  }

  override async executeBatch(sqlStatements: readonly string[]): Promise<void> {
    return this.run(() => super.executeBatch(sqlStatements));
  }

  override async executeTransaction(statements: TransactionStatements): Promise<void> {
    return this.run(() => super.executeTransaction(statements));
  }

  private run<T>(op: () => Promise<T>): Promise<T> {
    if (this.reopenScope.getStore()) return op();
    return this.guard.run(() => this.admit(op));
  }

  /** Wait out a reopen, then count the statement in until it settles. */
  private async admit<T>(op: () => Promise<T>): Promise<T> {
    while (this.gate) await this.gate;
    if (this.parked) throw new ObservabilityStoreParkedError(this.parked);
    this.inFlight += 1;
    try {
      return await op();
    } finally {
      this.inFlight -= 1;
      if (this.inFlight === 0) this.onDrained?.();
    }
  }

  private drain(timeoutMs: number): Promise<void> {
    if (this.inFlight === 0) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.onDrained = null;
        reject(
          new Error(
            `${this.inFlight} statement(s) still running on the old instance after ` +
              `${timeoutMs}ms; not closing under them`,
          ),
        );
      }, timeoutMs);
      timer.unref?.();
      this.onDrained = () => {
        clearTimeout(timer);
        this.onDrained = null;
        resolve();
      };
    });
  }

  private async replaceInstance(): Promise<void> {
    let release!: () => void;
    this.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      await this.drain(this.options.drainTimeoutMs ?? REOPEN_DRAIN_TIMEOUT_MS);
      await this.reopenScope.run(true, () => this.standUpInstance());
    } finally {
      this.gate = null;
      release();
    }
  }

  /** Runs with the gate held and nothing in flight on the old instance. */
  private async standUpInstance(): Promise<void> {
    const log = this.options.log ?? (() => undefined);
    await super.close();
    try {
      try {
        await this.openCapped();
      } catch (error) {
        // Already on the replacement: there is nothing left to quarantine, and
        // doing it again would drop the corpse that holds the real history.
        if (this.schemaPending) throw error;
        log(
          `[observability-reopen] a fresh instance could not open the store either ` +
            `(${reasonOf(error)}); quarantining it`,
        );
        await super.close();
        const movedTo = await quarantineObservabilityStore(this.dbPath);
        this.schemaPending = true;
        log(
          `[observability-reopen] QUARANTINED the observability store while serving; ` +
            `${movedTo ? `moved to ${movedTo}` : "deleted"} and starting an empty one — ` +
            `this tenant's trace and log history is gone, agents are unaffected`,
        );
        await this.openCapped();
      }
      if (this.schemaPending) {
        await this.options.rebuildSchema?.();
        this.schemaPending = false;
      }
      this.parked = null;
    } catch (error) {
      await super.close();
      this.parked = reasonOf(error);
      throw error;
    }
  }

  private async openCapped(): Promise<void> {
    await this.options.reapplySettings(this);
    // Fold the WAL now, under our control, rather than letting the next
    // ingest COMMIT inherit the checkpoint debt that killed the last
    // instance. Also proves the store actually serves before `run` retries
    // the caller's op.
    await this.execute("CHECKPOINT");
  }
}
