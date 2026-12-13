import { withTurnCommandEnv } from "./claude-api-turn.js";
import { codingRunOfCommand, currentCodingRunTurn, startCodingRunInBackground } from "./coding-run-background.js";
import { sandboxStartFolder, startFolderRefusal } from "./command-start-folder.js";
import { carryProcesses, type CarriedProcesses } from "./process-carry.js";
import { forgetProcessKill, noteProcessKilledOnPurpose } from "./process-follow-ups.js";
import { AsyncLocalStorage } from "node:async_hooks";

import { LocalSandbox } from "@mastra/core/workspace";
import type {
  CommandResult,
  ExecuteCommandOptions,
  LocalSandboxOptions,
} from "@mastra/core/workspace";

import {
  MEMORY_LIMIT_BYTES,
  RUNTIME_LIMITS,
  decideAdmission,
  readCgroupMemoryWorkingSetBytes,
} from "./runtime-limits.js";
import { makeUidExecuteCommand } from "./uid-isolation.js";

/**
 * Extra context for per-agent OS-uid isolation (`MASTRA_SANDBOX_ISOLATION=uid`).
 * When present, `execute_command` is replaced with a uid-dropping implementation
 * instead of Mastra's in-process spawn. See uid-isolation.ts.
 */
export type UidIsolationContext = {
  root: string;
  slug: string;
  agentRoot: string;
};

/**
 * Process-global concurrency gate for sandbox command execution.
 *
 * Every agent gets its own `LocalSandbox` (see `workspaceFor`), but they all
 * run inside this one Node process on a single VM. A sandbox command spawns a
 * child process whose CPU and memory are unbounded per call, and BOTH the
 * interactive stream path and the background-run path fire them with no other
 * shared ceiling: the background-run concurrency cap only bounds queued runs,
 * and interactive `agent.stream()` requests bypass it entirely. So a burst of
 * concurrent `execute_command` calls (package installs, builds, data crunching)
 * is the resource that actually falls over first — it can starve the CPU or OOM
 * the box, which kills the Node server and trips the Docker restart loop rather
 * than degrading gracefully.
 *
 * This gate bounds how many foreground commands run at once across the whole
 * runtime. Excess calls QUEUE (FIFO) until a slot frees — they are not
 * rejected, because a slow command degrades better than a crashed runtime. The
 * cap is `RUNTIME_LIMITS.sandboxExecConcurrency` — derived from the box's actual
 * memory at boot (see `runtime-limits.ts`), overridable via
 * `MASTRA_SANDBOX_EXEC_CONCURRENCY`. Read at module scope so it is shared across
 * every agent's sandbox.
 *
 * Scope note: this gates `sandbox.executeCommand` (foreground commands, the
 * burst-OOM case). Detached background processes (`background: true` →
 * `sandbox.processes.spawn`) are intentionally long-lived, so they can't share
 * this queue — a parked detached process would hold its slot for its whole
 * lifetime. They get their own gate below (`spawn cap`), which REJECTS over
 * the cap instead of queueing: the caller retries after a running process
 * finishes, and the error says so.
 */
const EXEC_CONCURRENCY = RUNTIME_LIMITS.sandboxExecConcurrency;

/**
 * MEMORY-AWARE admission under the count cap — the same `decideAdmission`
 * policy the background-run scheduler uses, applied to the exec lane.
 *
 * Until 2026-08-23 this lane was the one place the box's live memory was never
 * consulted: the count cap was computed once at boot and the semaphore counted
 * permits, nothing else. That was also the lane that OOMs the box — a command
 * budgets 0.25 GiB against a run's 0.15 — and the boot-time number goes stale
 * as the resident baseline warms (one computer: 1.88 GiB fresh → ~2.8 GiB at the
 * DuckDB plateau, ≈4 commands' worth of headroom gone with the cap none the
 * wiser). Now every grant asks the cgroup first.
 *
 * Same contract as the run gate, adapted to a semaphore:
 *   - over the watermark with commands in flight → new commands PARK (still
 *     FIFO, never rejected outright) and a poll re-checks as memory drains;
 *   - forward progress: with NOTHING in flight one command is always admitted —
 *     a lone command is bounded by the OOM killer, and a small box whose warmed
 *     baseline idles near the watermark must not deadlock its terminal;
 *   - ramp: at most `memAdmitStep` grants per poll window, so a burst faults
 *     its pages before the next batch is let in (the thundering-herd guard);
 *   - fail-safe: gate on but memory unreadable → total concurrency clamps to
 *     the auto-derived cap, so a raised override is never trusted blind;
 *   - deadline: a waiter held by MEMORY (not by the count) longer than
 *     `EXEC_MEM_WAIT_MS` is rejected with a retryable error. Count waits still
 *     queue indefinitely, as they always have — commands are short, the count
 *     self-drains. Memory pressure from resident consumers (browsers, the
 *     trace store) does not, and a command that outlives its caller's timeout
 *     would run orphaned, spending the very memory it waited for.
 *
 * `MASTRA_BACKGROUND_RUN_MEM_HIGH_PCT >= 1` disables this gate along with the
 * run gate (one knob, one coherent pressure story) and the lane degenerates to
 * the plain counted semaphore it was before.
 */
const EXEC_GATE_POLL_MS = 500;
const EXEC_MEM_WAIT_MS = (() => {
  const raw = process.env.MASTRA_SANDBOX_EXEC_MEM_WAIT_MS;
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 60_000;
})();
const THROTTLE_LOG_DEBOUNCE_MS = 2_000;

export type ExecGate = {
  run<T>(fn: () => Promise<T>): Promise<T>;
  /** Live counts (for logs/tests). */
  activeCount(): number;
  queuedCount(): number;
};

type ExecWaiter = {
  resolve: () => void;
  reject: (err: Error) => void;
  enqueuedAt: number;
  settled: boolean;
};

/**
 * Pure gate factory — unit-testable with a fake memory reader and tight
 * timings; the module binding below feeds it the derived limits and the real
 * cgroup reader.
 */
export function makeExecGate(opts: {
  countCap: number;
  /** Fail-safe ceiling when the gate is on but memory is unreadable. */
  safeCap: number;
  highPct: number;
  step: number;
  limitBytes: number;
  readCurrentBytes: () => number | null;
  pollMs?: number;
  /** Reject a memory-held waiter after this long. 0 rejects immediately on a throttled poll. */
  memWaitMs?: number;
  onThrottle?: (info: { utilPct: number | null; active: number; queued: number }) => void;
}): ExecGate {
  const pollMs = opts.pollMs ?? EXEC_GATE_POLL_MS;
  const memWaitMs = opts.memWaitMs ?? EXEC_MEM_WAIT_MS;
  // Matches decideAdmission's own gateConfigured test; checked here too so a
  // disabled gate skips the cgroup read and the ramp entirely.
  const gateOn = opts.highPct > 0 && opts.highPct < 1 && opts.limitBytes > 0;

  let active = 0;
  const waiters: ExecWaiter[] = [];
  let pollTimer: NodeJS.Timeout | null = null;
  // Ramp accounting: grants inside one poll window count against `step`.
  let windowStart = 0;
  let grantedInWindow = 0;
  let lastThrottleLogAt = 0;

  function admission() {
    return decideAdmission({
      countCap: opts.countCap,
      activeCount: active,
      currentBytes: gateOn ? opts.readCurrentBytes() : null,
      limitBytes: opts.limitBytes,
      highPct: opts.highPct,
      step: opts.step,
      safeCap: opts.safeCap,
    });
  }

  /** May one more command start right now? Increments `active` on yes. */
  function tryGrantOne(): boolean {
    if (!gateOn) {
      if (active >= opts.countCap) return false;
      active += 1;
      return true;
    }
    const now = Date.now();
    if (now - windowStart >= pollMs) {
      windowStart = now;
      grantedInWindow = 0;
    }
    const a = admission();
    if (a.capacity <= 0) return false;
    // Forward progress is exempt from the ramp: with nothing in flight the one
    // admitted command IS the ramp.
    if (active > 0 && grantedInWindow >= opts.step) return false;
    grantedInWindow += 1;
    active += 1;
    return true;
  }

  function takeNextLive(): ExecWaiter | null {
    for (;;) {
      const w = waiters.shift();
      if (!w) return null;
      if (!w.settled) return w;
    }
  }

  function sweepExpired(now: number): void {
    for (const w of waiters) {
      if (!w.settled && now - w.enqueuedAt > memWaitMs) {
        w.settled = true;
        w.reject(
          new Error(
            "The agent computer is at its memory limit right now, so this command waited too long for a free slot. " +
              "Try again shortly — finishing work frees memory — or stop a background process or browser session you no longer need.",
          ),
        );
      }
    }
  }

  function drain(): void {
    while (waiters.length > 0 && tryGrantOne()) {
      const w = takeNextLive();
      if (!w) {
        // Every parked entry was already settled (deadline) — undo the grant.
        active -= 1;
        break;
      }
      w.settled = true;
      w.resolve();
    }
    if (waiters.every((w) => w.settled)) {
      waiters.length = 0;
    }
    if (waiters.length === 0) return;
    // Still parked. If memory (not the count) is what holds them, the deadline
    // clock applies and the hold is worth a log line; either way re-poll, since
    // a freed slot is no longer the only thing that can change the answer.
    if (gateOn) {
      const a = admission();
      if (a.throttled) {
        sweepExpired(Date.now());
        const now = Date.now();
        if (now - lastThrottleLogAt >= THROTTLE_LOG_DEBOUNCE_MS) {
          lastThrottleLogAt = now;
          opts.onThrottle?.({
            utilPct: a.utilPct,
            active,
            queued: waiters.filter((w) => !w.settled).length,
          });
        }
      }
    }
    if (waiters.some((w) => !w.settled) && !pollTimer) {
      pollTimer = setTimeout(() => {
        pollTimer = null;
        drain();
      }, pollMs);
      pollTimer.unref?.();
    }
  }

  function acquire(): Promise<void> {
    // FIFO: never let a fresh call jump parked ones.
    if (waiters.length === 0 && tryGrantOne()) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      waiters.push({ resolve, reject, enqueuedAt: Date.now(), settled: false });
      drain();
    });
  }

  function release(): void {
    active -= 1;
    drain();
  }

  return {
    async run<T>(fn: () => Promise<T>): Promise<T> {
      await acquire();
      try {
        return await fn();
      } finally {
        release();
      }
    },
    activeCount: () => active,
    queuedCount: () => waiters.filter((w) => !w.settled).length,
  };
}

const execGate = makeExecGate({
  countCap: EXEC_CONCURRENCY,
  safeCap: RUNTIME_LIMITS.sandboxExecConcurrencyAuto,
  highPct: RUNTIME_LIMITS.memAdmitHighPct,
  step: RUNTIME_LIMITS.memAdmitStep,
  limitBytes: MEMORY_LIMIT_BYTES,
  readCurrentBytes: readCgroupMemoryWorkingSetBytes,
  onThrottle: ({ utilPct, active, queued }) => {
    console.log(
      `[sandbox-exec] memory admission holding commands (util=${utilPct ?? "?"}%, active=${active}, queued=${queued})`,
    );
  },
});

async function withExecSlot<T>(fn: () => Promise<T>): Promise<T> {
  return execGate.run(fn);
}

/**
 * Process-global cap on LIVE detached background processes, across every
 * agent's sandbox (each agent has its own `LocalProcessManager`, so a
 * per-sandbox count would miss the box-wide total that actually OOMs).
 *
 * A slot is held from spawn until the process exits (`handle.wait()` settles
 * on close for any reason — normal exit, kill, spawn-timeout). Over the cap
 * we REJECT rather than queue; the message tells the agent how to proceed.
 */
export type SpawnGate = {
  /** Wrap a spawn implementation; the wrapper holds a slot until the handle's `wait()` settles. */
  wrap: <A extends unknown[], H extends { wait: () => Promise<unknown> }>(
    baseSpawn: (...args: A) => Promise<H>,
  ) => (...args: A) => Promise<H>;
  /** Live background-process count (for logs/tests). */
  activeCount: () => number;
};

/** Pure gate factory — unit-testable with fake handles; the module binding below feeds it the derived cap. */
export function makeSpawnGate(cap: number): SpawnGate {
  let active = 0;
  return {
    wrap:
      (baseSpawn) =>
      async (...args) => {
        if (active >= cap) {
          throw new Error(
            `Background process limit reached (${active}/${cap} running on this agent computer). ` +
              `Wait for one to finish (check with get_process_output), kill one you no longer need, or run the command in the foreground.`,
          );
        }
        // Reserve BEFORE the async spawn — two interleaved calls must not both
        // pass the check at cap-1.
        active += 1;
        try {
          const handle = await baseSpawn(...args);
          void Promise.resolve(handle.wait())
            .catch(() => {})
            .finally(() => {
              active -= 1;
            });
          return handle;
        } catch (err) {
          active -= 1;
          throw err;
        }
      },
    activeCount: () => active,
  };
}

const bgProcessGate = makeSpawnGate(RUNTIME_LIMITS.backgroundProcessConcurrency);

/**
 * Set while a FOREGROUND command runs. Mastra's default `executeCommand`
 * starts its process through `processes.spawn` — the same entry point
 * detached background processes use — so every foreground command also took
 * a background-process slot, and once those were full the next foreground
 * command was rejected ("Background process limit reached") instead of
 * queueing for an exec slot. Foreground spawns are already bounded by the
 * exec gate, so the background gate lets them through.
 */
const foregroundExec = new AsyncLocalStorage<true>();

/** Work around a foreground command: before it queues for an exec slot, and once it has ended. */
export type SandboxCommandHooks = {
  /** Runs first with the full command line; must not throw (lark-bot-token.ts). */
  beforeCommand?: (command: string) => Promise<void> | void;
  /**
   * Runs once the command has ended, with its result. A returned line is added
   * to the end of the command's stderr, where the agent reads it even when it
   * asked for only the last lines (lark-signin-watch.ts, lark-doc-refusal.ts).
   */
  afterCommand?: (result: CommandResult) => string | null | undefined;
  /**
   * Refuse `background: true`, and stop a foreground command after
   * `maxForegroundMs`. For a visitor's commands (workspace.ts): nothing a
   * stranger starts may outlive their turn or hold an exec slot for long.
   */
  noBackground?: boolean;
  maxForegroundMs?: number;
  /**
   * Who this sandbox works for (one agent and one person or conversation:
   * workspace.ts). Every sandbox with the same scope can read and stop the
   * background processes the others started, so one outlives a rebuild of
   * the agents (process-carry.ts).
   */
  processScope?: string;
};

/** What a refused background command tells the agent. */
export const NO_BACKGROUND_MESSAGE =
  "Background commands are not available on this turn. Run the command in the foreground.";

/** A foreground command's options with the hook's time limit applied. Exported for tests. */
export function capForegroundTimeout(
  hooks: SandboxCommandHooks,
  execOptions: ExecuteCommandOptions | undefined,
): ExecuteCommandOptions | undefined {
  const cap = hooks.maxForegroundMs;
  if (!cap) return execOptions;
  const asked = execOptions?.timeout;
  return { ...execOptions, timeout: typeof asked === "number" && asked > 0 ? Math.min(asked, cap) : cap };
}

async function runBeforeCommand(hooks: SandboxCommandHooks, command: string, args?: string[]): Promise<void> {
  if (!hooks.beforeCommand) return;
  try {
    await hooks.beforeCommand([command, ...(args ?? [])].join(" "));
  } catch {
    // A failed preparation never stops the command.
  }
}

/** Exported for tests. */
export function runAfterCommand(hooks: SandboxCommandHooks, result: CommandResult): CommandResult {
  if (!hooks.afterCommand) return result;
  try {
    const note = hooks.afterCommand(result);
    if (!note) return result;
    const stderr = result.stderr ?? "";
    return { ...result, stderr: `${stderr}${stderr && !stderr.endsWith("\n") ? "\n" : ""}${note}\n` };
  } catch {
    // A failed follow-up never changes the command's result.
    return result;
  }
}

/**
 * Build a `LocalSandbox` whose `executeCommand` is wrapped by the global exec
 * gate above. We construct the sandbox first (its base class assigns the real
 * `executeCommand` as an instance property in the constructor, guarded by
 * `if (!this.executeCommand)`), capture that implementation, then replace the
 * property with a wrapper that acquires a slot around it. A subclass prototype
 * override would defeat the base's guard and leave no implementation to call,
 * which is why we wrap the instance rather than `extends`.
 */
/**
 * A command's options with what its turn adds to the environment (the API key
 * switch, claude-api-turn.ts). The same options outside such a turn.
 */
function withTurnEnv<T extends { env?: NodeJS.ProcessEnv } | undefined>(options: T): T {
  const env = withTurnCommandEnv(options?.env);
  return env === options?.env ? options : ({ ...options, env } as T);
}

export function createLimitedSandbox(
  options: LocalSandboxOptions,
  uidIsolation?: UidIsolationContext,
  hooks: SandboxCommandHooks = {},
): LocalSandbox {
  // LocalSandbox has no "uid" backend — that's Agent OS's own layer. Construct it
  // as "none" (so its base executeCommand exists as a fallback) and swap in the
  // uid-dropping implementation below. Everything else about the sandbox — cwd,
  // env, filesystem tools — is unchanged.
  const sandbox = new LocalSandbox(options);
  const base = sandbox.executeCommand;

  // Detached background processes (`background: true`) go through
  // `processes.spawn`, not `executeCommand` — gate them too (reject over cap;
  // see makeSpawnGate above). Wrap the instance property the same way as
  // `executeCommand` below: the base class assigns `spawn` in its constructor.
  const processes = sandbox.processes;
  if (processes) {
    if (hooks.processScope) carryProcesses(processes as unknown as CarriedProcesses, hooks.processScope);
    const baseSpawn = processes.spawn.bind(processes);
    const gatedSpawn = bgProcessGate.wrap(baseSpawn);
    processes.spawn = ((command: string, spawnOptions?: Parameters<typeof baseSpawn>[1]) => {
      // Every command a turn starts, foreground ones too (Mastra starts
      // those through here), gets what the turn adds to its environment.
      const withEnv = withTurnEnv(spawnOptions);
      const foreground = foregroundExec.getStore() === true;
      if (!foreground && hooks.noBackground) return Promise.reject(new Error(NO_BACKGROUND_MESSAGE));
      // The last look at the working folder before every start, background
      // ones included (`background: true` never passes executeCommand):
      // command-start-folder.ts.
      const refused = startFolderRefusal(sandboxStartFolder(withEnv?.cwd, sandbox.workingDirectory), sandbox.workingDirectory);
      if (refused) return Promise.reject(refused);
      return foreground ? baseSpawn(command, withEnv) : gatedSpawn(command, withEnv);
    }) as typeof processes.spawn;
    // A process killed on purpose (`kill_process`) needs no "it finished"
    // follow-up turn (process-follow-ups.ts).
    const baseKill = processes.kill.bind(processes);
    processes.kill = (async (...args: Parameters<typeof baseKill>) => {
      // Marked before the kill, so the mark is there when the process ends;
      // taken back when this sandbox had no such process to kill.
      const pid = String(args[0]);
      noteProcessKilledOnPurpose(pid);
      const killed = await baseKill(...args);
      if (!killed) forgetProcessKill(pid);
      return killed;
    }) as typeof processes.kill;
  }

  /**
   * A Claude Code or Codex run in a chat with a person goes to the background
   * whatever the agent asked (coding-run-background.ts); null for every other
   * command, which runs in the foreground as before. Not for a visitor's
   * commands, which may not outlive their turn, and not under uid isolation,
   * whose drop to the agent's own uid covers foreground commands only.
   */
  const codingRunInBackground = (
    command: string,
    args: string[] | undefined,
    execOptions: ExecuteCommandOptions | undefined,
  ): Promise<CommandResult | null> => {
    const turn = currentCodingRunTurn();
    if (!turn || !processes || hooks.noBackground || uidIsolation) return Promise.resolve(null);
    const line = [command, ...(args ?? [])].join(" ");
    const cli = codingRunOfCommand(line);
    if (!cli) return Promise.resolve(null);
    return startCodingRunInBackground({
      turn,
      cli,
      command: line,
      processes: processes as unknown as Parameters<typeof startCodingRunInBackground>[0]["processes"],
      options: execOptions,
    });
  };

  if (uidIsolation) {
    // Per-agent OS-uid isolation: run each shell command as the agent's uid via
    // setpriv instead of Mastra's same-uid in-process spawn. Still wrapped by
    // the global exec concurrency gate.
    const uidExec = makeUidExecuteCommand({
      root: uidIsolation.root,
      slug: uidIsolation.slug,
      agentRoot: uidIsolation.agentRoot,
      baseEnv: options.env ?? {},
    });
    sandbox.executeCommand = (
      command: string,
      args?: string[],
      given?: ExecuteCommandOptions,
    ): Promise<CommandResult> => {
      const execOptions = withTurnEnv(given);
      return runBeforeCommand(hooks, command, args)
        .then(() => codingRunInBackground(command, args, execOptions))
        .then((started) => started ?? withExecSlot(() => uidExec(command, args, execOptions)))
        .then((result) => runAfterCommand(hooks, result));
    };
    return sandbox;
  }

  if (base) {
    sandbox.executeCommand = (
      command: string,
      args?: string[],
      given?: ExecuteCommandOptions,
    ): Promise<CommandResult> => {
      const execOptions = withTurnEnv(given);
      // A command that cannot start in its working folder is refused before
      // anything else: before the hooks and the wait for an exec slot, and
      // before a coding run's start in the background, which would only fail
      // and be tried again in the foreground (command-start-folder.ts).
      const refused = startFolderRefusal(
        sandboxStartFolder(execOptions?.cwd, sandbox.workingDirectory),
        sandbox.workingDirectory,
      );
      if (refused) return Promise.reject(refused);
      return runBeforeCommand(hooks, command, args)
        .then(() => codingRunInBackground(command, args, execOptions))
        .then(
          (started) =>
            started ??
            withExecSlot(() =>
              foregroundExec.run(true, () =>
                base.call(sandbox, command, args, capForegroundTimeout(hooks, execOptions)),
              ),
            ),
        )
        .then((result) => runAfterCommand(hooks, result));
    };
  }
  return sandbox;
}
