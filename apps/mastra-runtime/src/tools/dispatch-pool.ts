/**
 * Bounded pool for inline `agent_run` dispatches.
 *
 * An inline dispatch is a whole agent turn — a model stream plus its tools —
 * running in-process inside the calling turn's tool call. It takes no
 * background-run slot and passes no memory admission, so its footprint rides
 * inside the parent's slot (`runInlineDispatch` in agent-run.ts). Nothing
 * bounded how many of those one box, or one turn, could have open at once:
 * the composer caps a message at three `@` mentions, but the model may call
 * `agent_run` as often as it likes in one step, and each child may fan out
 * again one level down, so one message could put a dozen concurrent model
 * streams plus their tools on a small per-tenant box with no queue in front.
 *
 * This is that queue, shaped like the exec and background-run gates it sits
 * beside (runtime-limits.ts, background-runs.ts):
 *
 *   - a runtime-wide cap on concurrent dispatches (`concurrency`), FIFO beyond
 *     it — a dispatch is never refused for being one too many, it waits;
 *   - a per-turn width (`perTurnConcurrency`), so one turn cannot take the
 *     whole pool. A turn at its width does not hold up other turns' waiters:
 *     they are admitted past it, FIFO among the eligible;
 *   - one slot reserved for depth-2 work. Depth-1 dispatches keep their slots
 *     while awaiting children, so letting them fill the pool would deadlock
 *     the tree. Depth-2 work cannot delegate further and can use any free slot;
 *   - the memory watermark background runs use (`decideAdmission`): over it
 *     with dispatches in flight, waiters hold until memory drains, re-checked
 *     every `pollMs`; with nothing in flight one is always admitted. Likewise,
 *     one depth-2 dispatch may start when no depth-2 work is running, so memory
 *     held by waiting parents cannot deadlock their children. Neither exception
 *     exceeds the total cap or its unreadable-memory fallback;
 *   - a waiter leaves the queue the moment its signal aborts (the composer's
 *     Stop, or the per-dispatch cancel), and gives up after `maxWaitMs` with a
 *     plain error rather than holding the parent's turn open forever.
 *
 * Pure over injected memory readers and timers so the tests can pin every
 * branch; `dispatchPool()` is the process-wide instance sized from the box.
 */

import {
  decideAdmission,
  MEMORY_LIMIT_BYTES,
  readCgroupMemoryWorkingSetBytes,
  RUNTIME_LIMITS,
} from "../runtime-limits.js";

/** Why a dispatch is waiting: no pool slot, its turn is at width, or memory. */
export type DispatchQueueReason = "slots" | "turn" | "memory";

/** The reservation relies on depth-2 work being unable to delegate again. */
export const MAX_DISPATCH_DEPTH = 2;
export type DispatchDepth = 1 | typeof MAX_DISPATCH_DEPTH;

export type DispatchPoolOptions = {
  /** Concurrent dispatches across the runtime; at least 2 for parent + child. */
  concurrency: number;
  /** The auto-derived cap — the fail-safe ceiling when memory is unreadable. */
  concurrencyAuto?: number;
  /** Concurrent dispatches one calling turn may hold. */
  perTurnConcurrency: number;
  /** The cgroup watermark gate; absent means count caps only. */
  memory?: {
    readCurrentBytes: () => number | null;
    limitBytes: number;
    highPct: number;
  };
  /** How often a memory-held queue re-checks the watermark. */
  pollMs?: number;
  /** Longest a waiter stays queued before it fails; Infinity disables. */
  maxWaitMs?: number;
};

export type DispatchQueuedInfo = { position: number; reason: DispatchQueueReason };

/** A granted slot. `release` is idempotent. */
export type DispatchSlot = { release: () => void };

export const DEFAULT_DISPATCH_POLL_MS = 500;
export const DEFAULT_DISPATCH_MAX_WAIT_MS = 10 * 60_000;

/** The queue gave up on a waiter: the box stayed full for `waitedMs`. */
export class DispatchQueueTimeoutError extends Error {
  readonly waitedMs: number;
  constructor(waitedMs: number) {
    super(`dispatch queue timeout after ${Math.round(waitedMs / 1000)}s`);
    this.name = "DispatchQueueTimeoutError";
    this.waitedMs = waitedMs;
  }
}

type Waiter = {
  turnKey: string;
  depth: DispatchDepth;
  held?: DispatchQueueReason;
  enqueuedAt: number;
  resolve: (slot: DispatchSlot) => void;
  reject: (error: Error) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
  timer?: ReturnType<typeof setTimeout>;
};

function abortError(): Error {
  return Object.assign(new Error("dispatch cancelled while queued"), { name: "AbortError" });
}

export class DispatchPool {
  private active = 0;
  private activeFirstLevel = 0;
  private readonly activeByTurn = new Map<string, number>();
  private readonly queue: Waiter[] = [];
  private pollTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly opts: DispatchPoolOptions) {
    for (const [name, cap] of [
      ["concurrency", opts.concurrency],
      ["concurrencyAuto", opts.concurrencyAuto ?? opts.concurrency],
    ] as const) {
      if (!Number.isInteger(cap) || cap < 2) {
        throw new Error(`DispatchPool: ${name} must be an integer >= 2 for parent + child`);
      }
    }
    if (!(opts.perTurnConcurrency >= 1)) {
      throw new Error("DispatchPool: perTurnConcurrency must be >= 1");
    }
  }

  /** Live counts — the admin status line, and a test seam. */
  stats(): { active: number; queued: number } {
    return { active: this.active, queued: this.queue.length };
  }

  /**
   * Wait for a slot. Resolves with the slot to release when the dispatch
   * ends; rejects with an AbortError when `signal` fires first, or with
   * `DispatchQueueTimeoutError` after `maxWaitMs`. `onQueued` fires once, only
   * when the dispatch could not start at once, with its place in line.
   */
  acquire(input: {
    turnKey: string;
    depth: DispatchDepth;
    signal?: AbortSignal;
    onQueued?: (info: DispatchQueuedInfo) => void;
  }): Promise<DispatchSlot> {
    if (input.signal?.aborted) return Promise.reject(abortError());
    return new Promise<DispatchSlot>((resolve, reject) => {
      const waiter: Waiter = {
        turnKey: input.turnKey,
        depth: input.depth,
        enqueuedAt: Date.now(),
        resolve,
        reject,
        signal: input.signal,
      };
      this.queue.push(waiter);

      if (input.signal) {
        waiter.onAbort = () => {
          if (this.remove(waiter)) reject(abortError());
        };
        input.signal.addEventListener("abort", waiter.onAbort, { once: true });
      }
      // Even a new arrival that could run immediately goes through the same
      // drain as older waiters. Memory may have recovered since the last poll.
      this.drain();
      const index = this.queue.indexOf(waiter);
      if (index === -1) return;

      const maxWait = this.opts.maxWaitMs ?? DEFAULT_DISPATCH_MAX_WAIT_MS;
      if (Number.isFinite(maxWait)) {
        waiter.timer = setTimeout(() => {
          if (this.remove(waiter)) {
            reject(new DispatchQueueTimeoutError(Date.now() - waiter.enqueuedAt));
          }
        }, maxWait);
        waiter.timer.unref?.();
      }
      input.onQueued?.({ position: index + 1, reason: waiter.held! });
    });
  }

  /** Why a waiter cannot start now, or null when it can. */
  private holdReason(waiter: Waiter, currentBytes: number | null): DispatchQueueReason | null {
    // Parents must leave a slot inside the safe ceiling even while memory is
    // readable: if the reader fails mid-turn, already-admitted parents cannot
    // release their slots until their children run. A raised override can use
    // the remaining capacity for depth-2 work, which has no such dependency.
    const memory = this.opts.memory;
    const memoryGated = memory &&
      memory.highPct > 0 && memory.highPct < 1 && memory.limitBytes > 0;
    const safeCap = memoryGated
      ? Math.min(this.opts.concurrency, this.opts.concurrencyAuto ?? this.opts.concurrency)
      : this.opts.concurrency;
    const cap = currentBytes === null ? safeCap : this.opts.concurrency;
    if (this.active >= cap) {
      return cap < this.opts.concurrency ? "memory" : "slots";
    }
    if (waiter.depth === 1 && this.activeFirstLevel >= safeCap - 1) return "slots";
    if ((this.activeByTurn.get(waiter.turnKey) ?? 0) >= this.opts.perTurnConcurrency) return "turn";
    if (!this.memoryAllows(waiter.depth, currentBytes)) return "memory";
    return null;
  }

  /**
   * The background-run admission policy, asked for one more dispatch: the
   * fail-safe ceiling when the cgroup is unreadable, the watermark hold when
   * work is in flight, and forward progress for an idle pool or nested lane.
   * Global capacity has already been checked, including the safe auto cap.
   */
  private memoryAllows(depth: DispatchDepth, currentBytes: number | null): boolean {
    const memory = this.opts.memory;
    if (!memory) return true;
    const decision = decideAdmission({
      countCap: this.opts.concurrency,
      activeCount: depth === 2 ? this.active - this.activeFirstLevel : this.active,
      currentBytes,
      limitBytes: memory.limitBytes,
      highPct: memory.highPct,
      step: 1,
      safeCap: this.opts.concurrencyAuto ?? this.opts.concurrency,
    });
    return decision.capacity > 0;
  }

  private grant({ turnKey, depth }: Waiter): DispatchSlot {
    this.active += 1;
    if (depth === 1) this.activeFirstLevel += 1;
    this.activeByTurn.set(turnKey, (this.activeByTurn.get(turnKey) ?? 0) + 1);
    let released = false;
    return {
      release: () => {
        if (released) return;
        released = true;
        this.active -= 1;
        if (depth === 1) this.activeFirstLevel -= 1;
        const remaining = (this.activeByTurn.get(turnKey) ?? 1) - 1;
        if (remaining <= 0) this.activeByTurn.delete(turnKey);
        else this.activeByTurn.set(turnKey, remaining);
        this.drain();
      },
    };
  }

  /** Drop a waiter from the line; false when it was already settled. */
  private remove(waiter: Waiter): boolean {
    const index = this.queue.indexOf(waiter);
    if (index === -1) return false;
    this.queue.splice(index, 1);
    this.detach(waiter);
    this.clearIdlePoll();
    return true;
  }

  private detach(waiter: Waiter): void {
    if (waiter.timer) clearTimeout(waiter.timer);
    if (waiter.signal && waiter.onAbort) {
      waiter.signal.removeEventListener("abort", waiter.onAbort);
    }
  }

  /**
   * Admit waiters in line order while the pool has room. A waiter whose turn
   * is at width, its depth's capacity, or its memory gate is skipped. A nested
   * child must be able to pass a held parent to use the reserved slot and the
   * nested lane's forward-progress exception.
   */
  private drain(): void {
    const currentBytes = this.opts.memory?.readCurrentBytes() ?? null;
    for (let i = 0; i < this.queue.length; ) {
      const waiter = this.queue[i]!;
      const held = this.holdReason(waiter, currentBytes);
      if (held !== null) {
        waiter.held = held;
        if (held === "memory") this.schedulePoll();
        i += 1;
        continue;
      }
      this.queue.splice(i, 1);
      this.detach(waiter);
      waiter.resolve(this.grant(waiter));
    }
    this.clearIdlePoll();
  }

  private clearIdlePoll(): void {
    if (this.queue.length === 0 && this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  /** One re-check timer at a time while a memory hold has anyone waiting. */
  private schedulePoll(): void {
    if (this.pollTimer || this.queue.length === 0) return;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      this.drain();
    }, this.opts.pollMs ?? DEFAULT_DISPATCH_POLL_MS);
    this.pollTimer.unref?.();
  }
}

function defaultOptions(): DispatchPoolOptions {
  return {
    concurrency: RUNTIME_LIMITS.dispatchConcurrency,
    concurrencyAuto: RUNTIME_LIMITS.dispatchConcurrencyAuto,
    perTurnConcurrency: RUNTIME_LIMITS.dispatchPerTurnConcurrency,
    memory: {
      readCurrentBytes: readCgroupMemoryWorkingSetBytes,
      limitBytes: MEMORY_LIMIT_BYTES,
      highPct: RUNTIME_LIMITS.memAdmitHighPct,
    },
  };
}

let pool: DispatchPool = new DispatchPool(defaultOptions());

/** The process-wide pool, sized from the box at boot (runtime-limits.ts). */
export function dispatchPool(): DispatchPool {
  return pool;
}

/**
 * Replace the process-wide pool. A test seam first, so the dispatch tests can
 * run against a small pool with a fake memory reader; pass no options to
 * restore the box-sized default.
 */
export function configureDispatchPool(options?: DispatchPoolOptions): DispatchPool {
  pool = new DispatchPool(options ?? defaultOptions());
  return pool;
}
