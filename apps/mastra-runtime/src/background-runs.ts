import { followUpWatchCount, pendingFollowUpSessionIds } from "./process-follow-ups.js";
import { randomUUID } from "node:crypto";
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";

import type { RuntimeState } from "./agents.js";
import { readRunProgress, withBackgroundRunIdentity } from "./background-run-progress.js";
import { formatClockContextMessage } from "./agent-request-context.js";
import { claudeApiKeyTurnEnv, runWithTurnCommandEnv } from "./claude-api-turn.js";
import { codingCliChoiceMessages } from "./coding-cli-choice.js";
import { codingRunTurn, drivesCodingCli, runInCodingRunTurn } from "./coding-run-background.js";
import { codingSessionContextMessages } from "./coding-sessions.js";
import { macFolderContextMessages } from "./tools/mac-folder.js";
import { voiceChoiceMessages } from "./voice-choice.js";
import {
  MEMORY_LIMIT_BYTES,
  RUNTIME_LIMITS,
  readCgroupMemoryWorkingSetBytes,
  readHeapMemoryUsage,
  decideAdmission,
  type AdmissionDecision,
} from "./runtime-limits.js";
import type { BackgroundRunRecord, BackgroundRunStatus } from "./background-runs-types.js";
import { agentActivity } from "./agent-activity.js";
import { agentosTurns } from "./agentos-turns.js";
import { activeBrowserTakeovers, browsersInPersonsHands } from "./browser-takeover.js";
import {
  backgroundRunLockKey,
  backgroundRunsDir,
  chunkTypeFromValue,
  errorMessage,
  frameFromChunk,
  isAbortError,
  isEvalBackgroundRun,
  isRecord,
  isTerminalStatus,
  jsonSafeConcurrency,
  logBackgroundRun,
  numberFromEnv,
  numberFromQuery,
  parseEnqueueBody,
  queuedRunExpiry,
  sleep,
  stringValue,
  toRequestContext,
  triggerBackgroundRunner,
} from "./background-runs-util.js";
import { trimRunStreamChunk } from "./stream-chunk-trim.js";
import {
  closeRunSteering,
  endRunSteering,
  noteSteerRead,
  openRunSteering,
  steerRun,
  steerWithdrawnChunk,
  takeWithdrawnSteers,
  type SteerAgent,
} from "./background-run-steer.js";
import {
  appendRunEvent,
  createRunStreamBody,
  listRunEvents,
  persistBackgroundRun,
  readBackgroundRun,
  readBackgroundRunFile,
} from "./background-runs-store.js";
import {
  captureRunFailure,
  captureRuntimeError,
  captureRuntimeMessage,
} from "./sentry.js";
type HonoLike = {
  get: (path: string, handler: (c: BackgroundRunContext) => Promise<Response> | Response) => void;
  post: (path: string, handler: (c: BackgroundRunContext) => Promise<Response> | Response) => void;
};

type BackgroundRunContext = {
  req: {
    json: () => Promise<unknown>;
    param: (name: string) => string | undefined;
    query: (name: string) => string | undefined;
  };
  json: (data: unknown, status?: number) => Response;
};


export type BackgroundStreamOutput = {
  fullStream?: ReadableStream<unknown>;
  text?: Promise<string> | string;
  /** Core's own "the output has settled" promise; the completion watcher waits on it too. */
  _waitUntilFinished?: () => Promise<unknown>;
};

/**
 * Background-run concurrency is sized from the box's actual memory/CPU at boot
 * (see `runtime-limits.ts`), overridable via `MASTRA_BACKGROUND_RUN_CONCURRENCY`
 * / `MASTRA_BACKGROUND_RUN_PER_AGENT_CONCURRENCY`. The per-thread lock
 * (`backgroundRunLockKey`) is a separate guard that still prevents two
 * simultaneous runs on the same chat session from clobbering Mastra memory
 * writes regardless of these caps.
 */
const BACKGROUND_RUN_CONCURRENCY = RUNTIME_LIMITS.backgroundRunConcurrency;
const BACKGROUND_RUN_PER_AGENT_CONCURRENCY = RUNTIME_LIMITS.backgroundRunPerAgentConcurrency;
// Memory-aware admission (the dynamic gate under the count cap — see runtime-limits.ts).
const BACKGROUND_RUN_MEM_HIGH_PCT = RUNTIME_LIMITS.memAdmitHighPct;
const BACKGROUND_RUN_HEAP_HIGH_PCT = RUNTIME_LIMITS.heapAdmitHighPct;
const BACKGROUND_RUN_MEM_ADMIT_STEP = RUNTIME_LIMITS.memAdmitStep;
const BACKGROUND_RUN_MEM_GATE_ENABLED =
  BACKGROUND_RUN_MEM_HIGH_PCT > 0 && BACKGROUND_RUN_MEM_HIGH_PCT < 1 && MEMORY_LIMIT_BYTES > 0;
// Conservative ceiling when a configured RAM or heap reading is unavailable.
// The measured 24-run tier retains its previous 16-run fallback.
const BACKGROUND_RUN_CONCURRENCY_SAFE = RUNTIME_LIMITS.backgroundRunConcurrencySafe;
const BACKGROUND_RUN_SCHEDULER_POLL_MS = 250;
const BACKGROUND_RUN_WATCHDOG_MS = 5_000;
// Two clocks for a queued run (see `queuedRunExpiry`): a short one for time
// spent waiting for a runtime slot with the per-thread lock free, and a long
// ceiling for time spent queued behind the chat's previous, still-running
// reply. The ceiling is a backstop, not a budget: a follow-up should outlive
// any legitimate reply, and Stop already ends a run whose tool never returns.
const BACKGROUND_RUN_QUEUE_TIMEOUT_MS = numberFromEnv(
  process.env.MASTRA_BACKGROUND_RUN_QUEUE_TIMEOUT_MS,
  120_000,
  1_000,
  Number.POSITIVE_INFINITY,
);
const BACKGROUND_RUN_THREAD_WAIT_TIMEOUT_MS = numberFromEnv(
  process.env.MASTRA_BACKGROUND_RUN_THREAD_WAIT_TIMEOUT_MS,
  60 * 60_000,
  1_000,
  Number.POSITIVE_INFINITY,
);
const BACKGROUND_RUN_MAX_QUEUE_DEPTH = numberFromEnv(
  process.env.MASTRA_BACKGROUND_RUN_MAX_QUEUE_DEPTH,
  100,
  1,
  Number.POSITIVE_INFINITY,
);
const BACKGROUND_RUN_PROVIDER_DEFAULT_CONCURRENCY = numberFromEnv(
  process.env.MASTRA_BACKGROUND_RUN_PROVIDER_CONCURRENCY_DEFAULT,
  Number.POSITIVE_INFINITY,
  1,
  Number.POSITIVE_INFINITY,
);
const BACKGROUND_RUN_ANTHROPIC_CONCURRENCY = RUNTIME_LIMITS.backgroundRunAnthropicConcurrency;
const BACKGROUND_RUN_SWEEPER_MS = 5 * 60 * 1000;
// How far back we look when generating the sweeper batch. Records older than
// this with terminal status have almost certainly been reconciled already and
// don't need to be re-sent every cycle.
const BACKGROUND_RUN_SWEEPER_LOOKBACK_MS = 60 * 60 * 1000;
const BACKGROUND_RUN_SWEEPER_BATCH = 100;
let backgroundRunnerActive = false;
let backgroundRunnerNeedsDrain = false;
// Per-thread locks held by runs the drain loop is currently processing
// (`backgroundRunLockKey`). Module scope rather than a drain-local set so the
// enqueue path can tell a sender their follow-up is waiting on this chat's
// own reply, and so the queue-expiry pass can keep that wait off the slot
// clock. Only one drain loop runs at a time (`backgroundRunnerActive`) and
// every entry is removed when its run settles, so the set is empty between
// drains.
const activeLockKeys = new Set<string>();
// Last moment each queued run was observed blocked by the per-thread lock.
// Feeds the slot clock's restart in `queuedRunExpiry`; entries are dropped
// as soon as the run leaves the queue.
const threadBlockedAt = new Map<string, number>();

class BackgroundRunQueueFullError extends Error {
  constructor(readonly queueDepth: number, readonly maxQueueDepth: number) {
    super(
      `runtime queue is full (${queueDepth}/${maxQueueDepth}); retry after active runs finish`,
    );
    this.name = "BackgroundRunQueueFullError";
  }
}

export function registerBackgroundRunRoutes(app: HonoLike, state: RuntimeState): void {
  app.post("/admin/background-runs", async (c) => {
    const body = await c.req.json().catch(() => null);
    const input = parseEnqueueBody(body);
    if (!input.ok) return c.json({ error: input.error }, 400);

    try {
      const agent = state.agents.get(input.agentSlug);
      if (!agent) return c.json({ error: `unknown agent ${input.agentSlug}` }, 404);

      const run = await enqueueBackgroundRun(state, input);
      triggerBackgroundRunner(state);
      return c.json({ ok: true, run });
    } catch (error) {
      if (error instanceof BackgroundRunQueueFullError) {
        return c.json(
          {
            error: error.message,
            code: "queue_full",
            queueDepth: error.queueDepth,
            maxQueueDepth: error.maxQueueDepth,
          },
          429,
        );
      }
      throw error;
    }
  });

  app.post("/admin/background-runs/drain", async (c) => {
    const result = await drainBackgroundRuns(state);
    return c.json({ ok: true, ...result });
  });

  // Authoritative "is this runtime busy?" check for the control-plane idle
  // sweep: counts non-terminal runs (queued/running/waiting_approval) so a
  // runtime is never scaled to zero with work still in flight. A person at the
  // controls of an agent's browser (browser-takeover.ts) counts too: no run is
  // active while they type, but scaling to zero under their hands would drop
  // the very sign-in the agent asked them for. So does a person using an
  // agent's browser from the Browser tab beside a chat (a watch), for a while
  // after their last click or key: there is nothing to hold there, but the
  // page they are in the middle of is just as easy to lose. So does an Agent OS turn
  // (agentos-turns.ts): its run lives in the channel pipeline, not here. And so
  // does every other run on this computer (agent-activity.ts), above all a
  // Lark / Slack / Teams / LINE turn, which has no row anywhere. The rollout and
  // Update read this same number, so a turn also holds off a restart. Those runs
  // overlap with the first two counts, hence max rather than a sum.
  app.get("/admin/active-runs", async (c) => {
    const runs = await countActiveBackgroundRuns(state);
    const takeovers = activeBrowserTakeovers();
    const inHands = browsersInPersonsHands();
    const turns = agentosTurns.activeCount();
    const agentRuns = agentActivity().runCount();
    // A background command an agent asked to be woken for (process-follow-ups.ts):
    // no run is active while it works, and sleeping would kill it unreported.
    const followUps = followUpWatchCount();
    return c.json({
      active: Math.max(runs + turns, agentRuns) + takeovers + inHands + followUps,
      runs,
      takeovers,
      inHands,
      turns,
      agentRuns,
      followUps,
    });
  });

  app.get("/admin/process-follow-ups", (c) =>
    c.json({ sessionIds: pendingFollowUpSessionIds() }),
  );

  app.get("/admin/background-runs/:runId", async (c) => {
    const run = await readBackgroundRun(state, c.req.param("runId") ?? "");
    if (!run) return c.json({ error: "run not found" }, 404);
    const progress = isTerminalStatus(run.status) ? null : await readRunProgress(state.env.root, run.runId);
    return c.json({ ok: true, run: { ...run, progress: progress?.message ?? null } });
  });

  app.post("/admin/background-runs/:runId/cancel", async (c) => {
    const run = await cancelBackgroundRun(state, c.req.param("runId") ?? "");
    if (!run) return c.json({ error: "run not found" }, 404);
    return c.json({ ok: true, run });
  });

  // A message for the reply that is still running (background-run-steer.ts).
  // `delivered: false` is an answer, not an error: the caller sends the
  // message the ordinary way, as the next turn.
  app.post("/admin/background-runs/:runId/steer", async (c) => {
    const runId = c.req.param("runId") ?? "";
    const body = await c.req.json().catch(() => null);
    const id = isRecord(body) ? stringValue(body.id) : null;
    const content = isRecord(body) && typeof body.content === "string" ? body.content : "";
    if (!id || !content.trim()) return c.json({ error: "id and content are required" }, 400);
    const run = await readBackgroundRun(state, runId);
    if (!run) return c.json({ error: "run not found" }, 404);
    if (run.status !== "running") return c.json({ ok: true, delivered: false, reason: "not_running" });
    try {
      return c.json({ ok: true, ...(await steerRun(runId, { id, content })) });
    } catch (error) {
      logBackgroundRun("warn", "steer failed", { runId, error: errorMessage(error) });
      return c.json({ ok: true, delivered: false, reason: "not_running" });
    }
  });

  app.get("/admin/background-runs/:runId/events", async (c) => {
    const runId = c.req.param("runId") ?? "";
    const run = await readBackgroundRun(state, runId);
    if (!run) return c.json({ error: "run not found" }, 404);
    const after = numberFromQuery(c.req.query("after"), 0);
    // `types` narrows the read to the agent-stream frames a caller renders.
    // A progress view wants `tool-call` and the `text-*` trio; without this it
    // also pays for `tool-result` and `step-start`, which carry whole tool
    // outputs and request bodies. Absent or empty = everything, as before.
    const types = (c.req.query("types") ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    // The answer is limited in size (`EVENTS_RESPONSE_MAX_CHARS`). When
    // `hasMore` is true the caller asks again with `after=<lastSeq>`.
    const { events, lastSeq, hasMore } = await listRunEvents(
      state,
      runId,
      after,
      types.length > 0 ? new Set(types) : undefined,
    );
    return c.json({ ok: true, run, events, lastSeq, hasMore });
  });

  app.get("/admin/background-runs/:runId/stream", async (c) => {
    const runId = c.req.param("runId") ?? "";
    const run = await readBackgroundRun(state, runId);
    if (!run) return c.json({ error: "run not found" }, 404);
    const after = numberFromQuery(c.req.query("after"), 0);
    const body = createRunStreamBody(state, runId, after);
    return new Response(body, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Background-Run-Id": runId,
        "X-Background-Run-Status": run.status,
        "X-Background-Run-Seq": String(run.eventSeq),
      },
    });
  });
}

/**
 * Stop a run: the cancel route, and an evaluation ending a test that ran out of
 * time or stopped at an approval nobody can give. Null when there is no such run.
 */
export async function cancelBackgroundRun(
  state: RuntimeState,
  runId: string,
): Promise<BackgroundRunRecord | null> {
  const run = await readBackgroundRun(state, runId);
  if (!run) return null;

  // Always stamp cancel intent first so downstream lifecycle owners (the
  // run processor's catch block, `consumeRunStream`'s polling backstop)
  // can observe it. `cancelledRuns` is the legacy fast-path signal kept
  // alongside the native `AbortController` because the consume loop
  // checks it between reads — that gives us a clean early exit even if
  // the abort hasn't yet propagated through Mastra's internal stream.
  state.cancelledRuns.add(runId);
  const now = new Date().toISOString();

  // `queued` — nothing is running yet. Flip status synchronously and the
  // scheduler's early-exit in `processBackgroundRun` will respect it on
  // the next dispatch.
  if (run.status === "queued") {
    const cancelled = await persistBackgroundRun(state, {
      ...run,
      status: "cancelled",
      cancelRequestedAt: now,
      updatedAt: now,
      finishedAt: now,
    });
    await appendRunEvent(state, cancelled, {
      type: "status",
      payload: JSON.stringify({ type: "status", status: "cancelled" }),
    });
    return cancelled;
  }

  // Stamp the intent on disk for both `running` and `waiting_approval`.
  // The actual `cancelled` status transition happens below, after we
  // give Mastra the native signal to tear down.
  let next = await persistBackgroundRun(state, {
    ...run,
    cancelRequestedAt: now,
    updatedAt: now,
  });

  // Native Mastra abort. For `running`, this propagates through
  // `agent.stream(...)` and surfaces as `AbortError` in the run
  // processor's catch block, which then calls `markRunFinished("cancelled")`.
  // For `waiting_approval` there's no live stream to abort — the run
  // processor has already returned and the snapshot is parked inside
  // Mastra's storage waiting for an approve/decline. We still fire the
  // controller (in case a resume race is mid-flight) and then explicitly
  // call `declineToolCall(...)` below to release the snapshot.
  // Before the abort: a message steered into this reply and not read yet would
  // otherwise start a run of its own once the aborted one settles.
  closeRunSteering(runId);
  const controller = state.runControllers.get(runId);
  controller?.abort();

  if (run.status === "waiting_approval" && run.mastraRunId) {
    const agent = state.agents.get(run.agentSlug);
    if (agent) {
      try {
        const decliner = agent as unknown as {
          declineToolCall: (options: {
            runId: string;
            toolCallId?: string;
            requestContext?: unknown;
            abortSignal?: AbortSignal;
          }) => Promise<BackgroundStreamOutput>;
        };
        // The decline itself releases the suspended workflow (Mastra
        // writes a "declined" tool-result into memory and resumes the
        // LLM). The returned stream represents the LLM's continuation,
        // which for a user-initiated CANCEL we explicitly do not want
        // to surface — passing the already-aborted signal tears down
        // any post-decline LLM output at the first chunk while still
        // letting the decline side effect complete.
        const declined = await decliner.declineToolCall({
          runId: run.mastraRunId,
          requestContext: toRequestContext(run.options.requestContext ?? {}),
          abortSignal: controller?.signal,
        });
        if (declined.fullStream) {
          // `consumeRunStream` honors both the cancel set and the abort
          // signal, so this drains a minimal number of chunks (typically
          // zero or one) and then exits — no zombie generator.
          await consumeRunStream(state, next, declined.fullStream).catch(
            (err) => {
              if (!isAbortError(err)) {
                logBackgroundRun("warn", "decline drain failed", {
                  runId,
                  error: errorMessage(err),
                });
              }
            },
          );
        }
      } catch (err) {
        if (!isAbortError(err)) {
          logBackgroundRun("warn", "declineToolCall on cancel failed", {
            runId,
            error: errorMessage(err),
          });
        }
      }
    }
    // `waiting_approval` runs aren't owned by an active processor task
    // (the processor already returned and the record is sitting in
    // `runRecords` waiting for approve/decline), so mark cancelled
    // here. `markRunFinished` is idempotent on terminal status.
    next = await markRunFinished(state, next, "cancelled");
    clearRunMappings(state, next);
  }
  // For `running` runs we deliberately do NOT call `markRunFinished`
  // here. The abort error will bubble through `processBackgroundRun`'s
  // catch block (which detects `AbortError` and writes the `cancelled`
  // transition), keeping a single source of truth for that lifecycle
  // edge and avoiding a duplicate `cancelled` status event in the
  // durable NDJSON log.
  return next;
}

// =============================================================================
// Boot recovery / fail-fast
// =============================================================================

/**
 * Scan the on-disk run directory at process boot. Anything still marked
 * `queued`, `running`, or `waiting_approval` was either owned by a prior
 * runtime process that died, or — if the epoch matches the current process —
 * was written by us in this boot but is being reloaded after a crash that
 * somehow preserved memory.
 *
 * Either way, the fail-fast contract says we do not auto-retry: those runs
 * are stamped `failed` so the chat UI / cron caller can decide to retrigger
 * explicitly. Without this step, a runtime restart leaves rows
 * stuck in `running` for the 30-minute stale window (the old behavior) and
 * the chat sidebar shows ghost "streaming" indicators until then.
 *
 * Must be called once during boot, after `state.runtimeEpoch` is set and
 * before `serve(...)` accepts new traffic.
 */
export async function recoverOrphanedRuns(state: RuntimeState): Promise<{
  scanned: number;
  failed: number;
}> {
  await mkdir(backgroundRunsDir(state), { recursive: true });
  const names = await readdir(backgroundRunsDir(state)).catch(() => []);
  let scanned = 0;
  let failed = 0;
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    scanned += 1;
    const record = await readBackgroundRunFile(join(backgroundRunsDir(state), name));
    if (!record) continue;
    if (record.runtimeEpoch === state.runtimeEpoch) continue;
    if (
      record.status !== "queued" &&
      record.status !== "running" &&
      record.status !== "waiting_approval"
    ) {
      continue;
    }
    const now = new Date().toISOString();
    const recovered = await persistBackgroundRun(state, {
      ...record,
      status: "failed",
      updatedAt: now,
      finishedAt: now,
      lastError:
        record.lastError ??
        "runtime restarted before run completed (fail-fast crash recovery)",
    });
    await appendRunEvent(state, recovered, {
      type: "error",
      payload: JSON.stringify({
        type: "status",
        status: "failed",
        error: recovered.lastError,
      }),
    });
    failed += 1;
  }
  if (scanned > 0) {
    logBackgroundRun("info", "boot recovery", {
      scanned,
      failed,
      epoch: state.runtimeEpoch,
    });
  }
  if (failed > 0) {
    // The crash itself was captured (or lost) in the previous process; this
    // makes the restart-with-orphaned-runs pattern visible fleet-wide.
    captureRuntimeMessage("runtime restarted before runs completed", {
      scanned,
      failed,
      epoch: state.runtimeEpoch,
    });
  }
  return { scanned, failed };
}

/**
 * Start the periodic background-run drain watchdog. The enqueue endpoint
 * already pings `/admin/background-runs/drain`, but that ping is
 * fire-and-forget — if it loses the request (boot race, transient socket
 * error) the run sits queued forever. The watchdog catches missed wakeups
 * by triggering a drain every `BACKGROUND_RUN_WATCHDOG_MS` regardless.
 *
 * Returns the timer handle so the caller can `clearInterval` it on shutdown
 * if needed. The handle is `unref`ed so it never holds the process alive.
 */
export function startBackgroundRunWatchdog(state: RuntimeState): NodeJS.Timeout {
  const timer = setInterval(() => {
    triggerBackgroundRunner(state);
  }, BACKGROUND_RUN_WATCHDOG_MS);
  timer.unref?.();
  return timer;
}

/**
 * Periodic sweeper that mirrors local background-run state onto the Agent OS
 * control plane (`background_agent_runs` table). The runtime is the source
 * of truth for the run lifecycle, but the Supabase row drives the chat
 * sidebar "active run" badge — without a connected client driving the
 * `/runs` GET reconciler, cron / agent-delegation paths would leave stale
 * rows behind forever. Run every `BACKGROUND_RUN_SWEEPER_MS`.
 *
 * Resolves to a no-op (without starting a timer) when `agentOsApiUrl` is not
 * configured — local dev / self-test runs don't have a control plane to
 * report back to.
 */
export function startBackgroundRunSweeper(state: RuntimeState): NodeJS.Timeout | null {
  if (!state.env.agentOsApiUrl) return null;
  const tick = () => {
    void runSweeperTick(state).catch((error) => {
      logBackgroundRun("warn", "sweeper tick failed", {
        error: errorMessage(error),
      });
    });
  };
  const timer = setInterval(tick, BACKGROUND_RUN_SWEEPER_MS);
  timer.unref?.();
  return timer;
}

async function runSweeperTick(state: RuntimeState): Promise<void> {
  if (!state.env.agentOsApiUrl) return;
  const dir = backgroundRunsDir(state);
  const names = await readdir(dir).catch(() => []);
  const cutoff = Date.now() - BACKGROUND_RUN_SWEEPER_LOOKBACK_MS;
  const runs: Array<{
    controlRunId: string;
    runtimeRunId: string;
    status: BackgroundRunStatus;
    updatedAt: string;
    finishedAt?: string;
    startedAt?: string;
    lastError?: string;
  }> = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const record = await readBackgroundRunFile(join(dir, name));
    if (!record) continue;
    if (!record.controlRunId) continue;
    const updatedMs = Date.parse(record.updatedAt);
    if (Number.isFinite(updatedMs) && updatedMs < cutoff) continue;
    runs.push({
      controlRunId: record.controlRunId,
      runtimeRunId: record.runId,
      status: record.status,
      updatedAt: record.updatedAt,
      finishedAt: record.finishedAt,
      startedAt: record.startedAt,
      lastError: record.lastError,
    });
    if (runs.length >= BACKGROUND_RUN_SWEEPER_BATCH) break;
  }
  if (runs.length === 0) return;
  const url = `${state.env.agentOsApiUrl.replace(/\/+$/, "")}/api/admin/background-runs/reconcile`;
  try {
    await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${state.env.gatewaySecret}`,
        "X-Mastra-Auth": state.env.gatewaySecret,
      },
      body: JSON.stringify({ runs }),
    });
  } catch (error) {
    logBackgroundRun("warn", "sweeper POST failed", {
      error: errorMessage(error),
      count: runs.length,
    });
  }
}

function clearRunMappings(state: RuntimeState, run: BackgroundRunRecord): void {
  state.runRecords.delete(run.runId);
  state.runRecords.delete(`${run.runId}__diskMeta`);
  if (run.mastraRunId) {
    state.mastraRunToRecord.delete(run.mastraRunId);
  }
}

// =============================================================================
// Enqueue + scheduler
// =============================================================================

/**
 * Options for one run's `agent.stream` call that can't go in its saved record
 * because they aren't data (an evaluation's fake-tool hooks). Set before the run
 * is enqueued. Losing them with the process is safe: boot recovery fails every
 * run from an earlier process (`recoverOrphanedRuns`), so none can resume without
 * them and reach a real tool.
 */
const runStreamOptions = new Map<string, Record<string, unknown>>();

export function setRunStreamOptions(runId: string, options: Record<string, unknown>): void {
  runStreamOptions.set(runId, options);
}

export function clearRunStreamOptions(runId: string): void {
  runStreamOptions.delete(runId);
}

export async function enqueueBackgroundRun(
  state: RuntimeState,
  input: {
    runId?: string;
    controlRunId?: string;
    agentSlug: string;
    messages: unknown;
    options: BackgroundRunRecord["options"];
  },
): Promise<BackgroundRunRecord> {
  const runId = input.runId ?? randomUUID();
  const existing = await readBackgroundRun(state, runId);
  if (existing) return existing;
  const queueDepth = await countQueuedBackgroundRuns(state);
  if (queueDepth >= BACKGROUND_RUN_MAX_QUEUE_DEPTH) {
    throw new BackgroundRunQueueFullError(queueDepth, BACKGROUND_RUN_MAX_QUEUE_DEPTH);
  }

  const now = new Date().toISOString();
  const run: BackgroundRunRecord = {
    version: 2,
    runId,
    runtimeEpoch: state.runtimeEpoch,
    controlRunId: input.controlRunId,
    agentSlug: input.agentSlug,
    messages: input.messages,
    options: {
      ...input.options,
      requestContext: withBackgroundRunIdentity(input.options.requestContext, runId, input.agentSlug),
    },
    status: "queued",
    attempts: 0,
    eventSeq: 0,
    createdAt: now,
    updatedAt: now,
  };
  await persistBackgroundRun(state, run);
  // Tell the sender what they are waiting on. A follow-up sent while this
  // chat's previous reply is still running waits for THAT reply (the
  // per-thread lock), which the chat UI words differently from a box with no
  // free slot — "as soon as a slot opens" is false when the box is idle.
  const lockKey = backgroundRunLockKey(run);
  const behindThread = lockKey != null && activeLockKeys.has(lockKey);
  await appendRunEvent(state, run, {
    type: "status",
    payload: JSON.stringify({
      type: "status",
      status: "queued",
      ...(behindThread ? { behind: "thread" } : {}),
    }),
  });
  logBackgroundRun("info", "run queued", {
    runId,
    agentSlug: input.agentSlug,
    queueDepth: queueDepth + 1,
    maxQueueDepth: BACKGROUND_RUN_MAX_QUEUE_DEPTH,
    ...(behindThread ? { behind: "thread" } : {}),
  });
  return (await readBackgroundRun(state, runId)) ?? run;
}

/**
 * How many NEW background runs the scheduler may START this tick — the dynamic
 * gate that sits UNDER the static count cap (`BACKGROUND_RUN_CONCURRENCY`).
 *
 * The count cap alone is the wrong knob: a wave of *heavy* runs OOM-crashes the
 * box well before the cap, while *light* runs leave it idle at the same count.
 * So we also:
 *   - hold new runs when cgroup RAM OR V8 heap utilisation reaches its watermark
 *     (let in-flight runs finish and free memory first), and
 *   - admit at most `memAdmitStep` runs per tick, so memory feedback catches up
 *     before the next batch — this is what prevents the thundering-herd a single
 *     high count cap caused (admitting ~50 heavy runs at once → OOM).
 *
 * Forward-progress guarantee: when nothing is running we always admit at least
 * one run even under memory pressure — otherwise a high memory baseline would
 * deadlock the queue. This is back-pressure, not a guarantee against OOM.
 */
function memoryAdmissionCapacity(activeCount: number): AdmissionDecision {
  return decideAdmission({
    countCap: BACKGROUND_RUN_CONCURRENCY,
    activeCount,
    currentBytes: BACKGROUND_RUN_MEM_GATE_ENABLED ? readCgroupMemoryWorkingSetBytes() : null,
    limitBytes: MEMORY_LIMIT_BYTES,
    highPct: BACKGROUND_RUN_MEM_HIGH_PCT,
    step: BACKGROUND_RUN_MEM_ADMIT_STEP,
    safeCap: BACKGROUND_RUN_CONCURRENCY_SAFE,
    heap: { usage: readHeapMemoryUsage(), highPct: BACKGROUND_RUN_HEAP_HIGH_PCT },
  });
}

export async function drainBackgroundRuns(state: RuntimeState): Promise<{
  started: boolean;
  processed: number;
  concurrency: number | null;
}> {
  if (backgroundRunnerActive) {
    backgroundRunnerNeedsDrain = true;
    return {
      started: false,
      processed: 0,
      concurrency: jsonSafeConcurrency(BACKGROUND_RUN_CONCURRENCY),
    };
  }
  backgroundRunnerActive = true;
  backgroundRunnerNeedsDrain = false;
  let processed = 0;
  const activeTasks = new Map<string, Promise<void>>();
  const activeAgentCounts = new Map<string, number>();
  const activeProviderCounts = new Map<string, number>();
  let lastThrottleLogAt = 0;
  try {
    for (;;) {
      const admission = memoryAdmissionCapacity(activeTasks.size);
      const capacity = admission.capacity;
      if (admission.throttled) {
        const now = Date.now();
        // Debounce: one line every ~2s while throttling, so a sustained burst
        // doesn't flood the log but the back-pressure is still observable.
        if (now - lastThrottleLogAt > 2_000) {
          lastThrottleLogAt = now;
          logBackgroundRun("info", "memory admission throttle", {
            active: activeTasks.size,
            utilPct: admission.utilPct,
            highPct: Math.round(BACKGROUND_RUN_MEM_HIGH_PCT * 100),
            heapUtilPct: admission.heapUtilPct,
            heapHighPct: Math.round(BACKGROUND_RUN_HEAP_HIGH_PCT * 100),
          });
        }
      }
      if (capacity > 0) {
        const selected = await selectRunnableBackgroundRuns(
          state,
          capacity,
          activeTasks,
          activeLockKeys,
          activeAgentCounts,
          activeProviderCounts,
        );
        for (const run of selected) {
          processed += 1;
          const lockKey = backgroundRunLockKey(run);
          const provider = runModelProvider(state, run);
          if (lockKey) activeLockKeys.add(lockKey);
          activeAgentCounts.set(
            run.agentSlug,
            (activeAgentCounts.get(run.agentSlug) ?? 0) + 1,
          );
          activeProviderCounts.set(
            provider,
            (activeProviderCounts.get(provider) ?? 0) + 1,
          );
          const task = processBackgroundRun(state, run)
            .catch((error) => {
              logBackgroundRun("error", "run task failed", {
                runId: run.runId,
                error: errorMessage(error),
              });
              // processBackgroundRun marks its own failures; an error escaping
              // it is runner-infrastructure breakage worth a real stack trace.
              captureRuntimeError(error, { runId: run.runId });
            })
            .finally(() => {
              activeTasks.delete(run.runId);
              if (lockKey) activeLockKeys.delete(lockKey);
              const count = (activeAgentCounts.get(run.agentSlug) ?? 1) - 1;
              if (count <= 0) activeAgentCounts.delete(run.agentSlug);
              else activeAgentCounts.set(run.agentSlug, count);
              const providerCount = (activeProviderCounts.get(provider) ?? 1) - 1;
              if (providerCount <= 0) activeProviderCounts.delete(provider);
              else activeProviderCounts.set(provider, providerCount);
            });
          activeTasks.set(run.runId, task);
        }
      }

      if (activeTasks.size === 0) {
        if (backgroundRunnerNeedsDrain) {
          backgroundRunnerNeedsDrain = false;
          continue;
        }
        break;
      }
      await Promise.race([
        ...activeTasks.values(),
        sleep(BACKGROUND_RUN_SCHEDULER_POLL_MS),
      ]);
    }
    return {
      started: true,
      processed,
      concurrency: jsonSafeConcurrency(BACKGROUND_RUN_CONCURRENCY),
    };
  } finally {
    await Promise.allSettled(activeTasks.values());
    backgroundRunnerActive = false;
  }
}

/**
 * Pick the queued runs that can start now, then fail the overdue ones among
 * the rest.
 *
 * Picking comes first on purpose. Expiry used to run before it, so a run that
 * had outwaited the slot timeout was failed on the very pass that had a slot
 * for it. And while runs are held back (memory or heap over its watermark, or
 * the count cap full) no pass runs at all, so that pass was the first to look
 * at it: on 2026-11-17, five messages each waited 157–340 s behind one
 * running reply and died the moment it ended. A run still fails when it is
 * past the timeout and a pass with room did not take it.
 *
 * Exported for tests.
 */
export async function selectRunnableBackgroundRuns(
  state: RuntimeState,
  capacity: number,
  activeTasks: Map<string, Promise<void>>,
  activeLockKeys: Set<string>,
  activeAgentCounts: Map<string, number>,
  activeProviderCounts: Map<string, number>,
): Promise<BackgroundRunRecord[]> {
  if (capacity <= 0) return [];
  const selected: BackgroundRunRecord[] = [];
  const selectedLockKeys = new Set<string>();
  const selectedAgentCounts = new Map<string, number>();
  const selectedProviderCounts = new Map<string, number>();
  const queued = await listQueuedBackgroundRuns(state);
  for (const run of fairRunnableOrder(queued)) {
    if (activeTasks.has(run.runId)) continue;
    const latest = await readBackgroundRun(state, run.runId);
    if (!latest || latest.status !== run.status) continue;
    const lockKey = backgroundRunLockKey(latest);
    if (lockKey && (activeLockKeys.has(lockKey) || selectedLockKeys.has(lockKey))) {
      continue;
    }
    const agentInUse =
      (activeAgentCounts.get(latest.agentSlug) ?? 0) +
      (selectedAgentCounts.get(latest.agentSlug) ?? 0);
    if (agentInUse >= BACKGROUND_RUN_PER_AGENT_CONCURRENCY) continue;
    const provider = runModelProvider(state, latest);
    const providerInUse =
      (activeProviderCounts.get(provider) ?? 0) +
      (selectedProviderCounts.get(provider) ?? 0);
    if (providerInUse >= providerConcurrencyLimit(provider)) continue;
    selected.push(latest);
    if (lockKey) selectedLockKeys.add(lockKey);
    selectedAgentCounts.set(
      latest.agentSlug,
      (selectedAgentCounts.get(latest.agentSlug) ?? 0) + 1,
    );
    selectedProviderCounts.set(
      provider,
      (selectedProviderCounts.get(provider) ?? 0) + 1,
    );
    if (selected.length >= capacity) break;
  }
  // A run picked just now holds its chat as much as one already running: a
  // follow-up behind it waits on that reply, not on a slot.
  const selectedIds = new Set(selected.map((run) => run.runId));
  await expireOverdueQueuedRuns(
    state,
    queued.filter((run) => !selectedIds.has(run.runId)),
    new Set([...activeLockKeys, ...selectedLockKeys]),
  );
  return selected;
}

function fairRunnableOrder(runs: BackgroundRunRecord[]): BackgroundRunRecord[] {
  const buckets = new Map<string, BackgroundRunRecord[]>();
  for (const run of runs) {
    const key = runFairnessKey(run);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(run);
    else buckets.set(key, [run]);
  }
  const orderedBuckets = Array.from(buckets.values()).sort((a, b) =>
    a[0]!.createdAt.localeCompare(b[0]!.createdAt),
  );
  const out: BackgroundRunRecord[] = [];
  while (orderedBuckets.length > 0) {
    for (let i = 0; i < orderedBuckets.length; ) {
      const next = orderedBuckets[i]!.shift();
      if (next) out.push(next);
      if (orderedBuckets[i]!.length === 0) orderedBuckets.splice(i, 1);
      else i += 1;
    }
  }
  return out;
}

function runFairnessKey(run: BackgroundRunRecord): string {
  const memory = isRecord(run.options.memory) ? run.options.memory : null;
  const thread =
    stringValue(memory?.thread) ??
    stringValue(memory?.threadId) ??
    stringValue(run.options.requestContext?.threadId);
  return `${run.agentSlug}:${thread ?? run.controlRunId ?? run.runId}`;
}

function runModelProvider(state: RuntimeState, run: BackgroundRunRecord): string {
  const model = state.rows.find((row) => row.slug === run.agentSlug)?.model ?? "";
  const provider = model.includes("/") ? (model.split("/", 1)[0] ?? "") : model;
  return provider.trim().toLowerCase() || "unknown";
}

function providerConcurrencyLimit(provider: string): number {
  if (provider === "anthropic") return BACKGROUND_RUN_ANTHROPIC_CONCURRENCY;
  const envKey = `MASTRA_BACKGROUND_RUN_PROVIDER_CONCURRENCY_${provider
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")}`;
  return numberFromEnv(
    process.env[envKey],
    BACKGROUND_RUN_PROVIDER_DEFAULT_CONCURRENCY,
    1,
    Number.POSITIVE_INFINITY,
  );
}

async function processBackgroundRun(state: RuntimeState, run: BackgroundRunRecord): Promise<void> {
  if (run.cancelRequestedAt) {
    await markRunFinished(state, run, "cancelled");
    return;
  }

  const agent = state.agents.get(run.agentSlug);
  if (!agent) {
    await markRunFinished(state, run, "failed", `unknown agent ${run.agentSlug}`);
    return;
  }

  const startedAt = new Date().toISOString();
  let current = await persistBackgroundRun(state, {
    ...run,
    status: "running",
    attempts: run.attempts + 1,
    startedAt,
    updatedAt: startedAt,
    lastError: undefined,
  });
  await appendRunEvent(state, current, {
    type: "status",
    payload: JSON.stringify({ type: "status", status: "running" }),
  });
  const queuedForMs = Math.max(0, Date.parse(startedAt) - Date.parse(run.createdAt));
  logBackgroundRun("info", "run started", {
    runId: run.runId,
    agentSlug: run.agentSlug,
    queuedForMs,
    concurrency: jsonSafeConcurrency(BACKGROUND_RUN_CONCURRENCY),
  });

  // Pure Mastra persistence: we no longer accumulate a structured assistant
  // snapshot here. Mastra's `agent.stream()` writes user + assistant rows to
  // its own memory using its own UUIDs; we just tee the live stream into the
  // NDJSON event log for SSE replay and let Mastra own the transcript.
  //
  // Cancellation: a per-run `AbortController` is registered on
  // `state.runControllers` before the stream call. The cancel HTTP handler
  // fires `controller.abort()`, which Mastra natively propagates through
  // `agent.stream(...)` so the stream tears down at the next chunk boundary.
  // We catch the resulting AbortError below and flip the record to
  // `cancelled` (not `failed`).
  const controller = new AbortController();
  state.runControllers.set(run.runId, controller);
  try {
    const streamer = agent as unknown as {
      stream: (input: unknown, options?: Record<string, unknown>) => Promise<BackgroundStreamOutput>;
    };
    const requestContext = toRequestContext(current.options.requestContext ?? {});
    const toolNames = state.rows.find((row) => row.slug === run.agentSlug)?.tool_names;
    const codingAgent = drivesCodingCli(toolNames);
    // API key on in the model picker: this message's commands get a relay
    // key, so its `claude` runs on the Keychain's Anthropic key
    // (claude-api-turn.ts). Off, they get nothing and `claude` runs on the plan.
    const commandEnv = claudeApiKeyTurnEnv({
      gatewaySecret: state.env.gatewaySecret,
      agentSlug: run.agentSlug,
      toolNames,
      requestContext,
    });
    // In the Mac app, the folder on the Mac this message names is opened
    // before the turn starts, and the turn is told where to run the coding CLI
    // from (tools/mac-folder.ts).
    const macFolder = codingAgent ? await macFolderContextMessages(run.agentSlug, requestContext, current.messages) : [];
    // A Claude Code or Codex run this turn starts goes to the background
    // whatever the agent asked, when the turn can be followed up
    // (coding-run-background.ts). The commands learn of the turn from here.
    const codingTurn = codingRunTurn(state.env, run.agentSlug, codingAgent, requestContext);
    const streamed = current;
    current = await runWithTurnCommandEnv(commandEnv, () => runInCodingRunTurn(codingTurn, async () => {
      const result = await streamer.stream(streamed.messages, {
        ...streamed.options,
        ...runStreamOptions.get(run.runId),
        requestContext,
        // The turn's clock, as a non-persisted context message placed right
        // before the user turn (see formatClockContextMessage for why it is
        // not in the system prompt). Taken now, not at enqueue: a run can wait
        // in the queue for up to an hour behind the reply it follows up.
        // Then the model and effort the person picked for the coding CLI this
        // agent drives, when they picked one (coding-cli-choice.ts), the
        // voice they picked for an agent that voices scripts (voice-choice.ts),
        // the folder on the Mac opened for this message, and the coding CLI
        // sessions earlier in this chat, to continue (coding-sessions.ts).
        context: [
          formatClockContextMessage(Date.now()),
          ...codingCliChoiceMessages(requestContext),
          ...voiceChoiceMessages(requestContext),
          ...macFolder,
          ...(codingAgent ? codingSessionContextMessages(state.env.root, run.agentSlug, requestContext) : []),
        ],
        abortSignal: controller.signal,
      });
      startRunSteering(streamed, agent as unknown as SteerAgent, result);
      if (!result.fullStream) return streamed;
      return (await consumeRunStream(state, streamed, result.fullStream)).run;
    }));
    // Respect a terminal status already written by `consumeRunStream`'s
    // cancel-polling backstop. Without this, a successful drain that
    // already wrote `cancelled` would get overwritten by `succeeded`
    // here.
    if (current.status !== "cancelled") {
      await markRunFinished(state, current, "succeeded");
    }
  } catch (error) {
    if (isAbortError(error)) {
      // `consumeRunStream`'s polling backstop may have already flipped the
      // record to `cancelled` and emitted the status event before the abort
      // surfaced as a thrown error. Skip a second `markRunFinished` in that
      // case so the durable log doesn't get a duplicate `cancelled` status
      // entry. For the more common case (abort caught mid-read), mark here.
      if (current.status !== "cancelled") {
        // Re-read the latest record so we pick up any `cancelRequestedAt`
        // (or other audit fields) the cancel HTTP handler stamped while
        // this stream was running. Without this refresh, `markRunFinished`
        // spreads our stale local `current` and silently overwrites the
        // freshly-written audit field back to `undefined`.
        const refreshed = (await readBackgroundRun(state, current.runId)) ?? current;
        current = await markRunFinished(state, refreshed, "cancelled");
      }
    } else {
      await markRunFinished(state, current, "failed", errorMessage(error));
    }
  } finally {
    state.cancelledRuns.delete(run.runId);
    state.runControllers.delete(run.runId);
    clearRunMappings(state, current);
    const lost = endRunSteering(run.runId);
    if (lost.length > 0) {
      // Core took these out of its queue and no chunk in this run's stream
      // says the loop read them: it answered them in a run of its own.
      logBackgroundRun("error", "steered messages left this run unread", { runId: run.runId, count: lost.length });
      captureRuntimeMessage("steered messages left a run unread", { runId: run.runId, count: lost.length });
    }
  }
}

/**
 * The reply can be steered from here on (background-run-steer.ts). Unread
 * steers are withdrawn the moment the output settles, in a reaction on core's
 * own finished promise: core's completion watcher waits on the same promise
 * through several more hops before it starts a run for what is still queued.
 * Exported for the integration test.
 */
export function startRunSteering(
  run: BackgroundRunRecord,
  agent: SteerAgent,
  output: BackgroundStreamOutput,
): void {
  openRunSteering(run.runId, agent, runMemoryTarget(run));
  const close = () => closeRunSteering(run.runId);
  void output._waitUntilFinished?.().then(close, close);
}

/** The memory thread a run writes to, as core addresses it. */
function runMemoryTarget(run: BackgroundRunRecord): { resourceId: string | null; threadId: string | null } {
  const memory = isRecord(run.options.memory) ? run.options.memory : null;
  return {
    resourceId: stringValue(memory?.resource) ?? stringValue(memory?.resourceId),
    threadId: stringValue(memory?.thread) ?? stringValue(memory?.threadId),
  };
}

/** Write the steers withdrawn so far into the run's log, where the web app reads them. */
async function reportWithdrawnSteers(
  state: RuntimeState,
  run: BackgroundRunRecord,
): Promise<BackgroundRunRecord> {
  const ids = takeWithdrawnSteers(run.runId);
  if (ids.length === 0) return run;
  return appendRunEvent(state, run, { type: "chunk", payload: frameFromChunk(steerWithdrawnChunk(ids)) });
}

type ConsumeResult = {
  run: BackgroundRunRecord;
  pendingAutoApprove: null; // Compatibility for existing stream consumers; never suspended.
};

/** Sentinel the abort race resolves to, so it can never be confused with a stream chunk. */
const RUN_ABORTED: unique symbol = Symbol("run-aborted");

/** Exported for the unit test — reached in production via `processBackgroundRun`. */
export async function consumeRunStream(
  state: RuntimeState,
  run: BackgroundRunRecord,
  stream: ReadableStream<unknown>,
): Promise<ConsumeResult> {
  const reader = stream.getReader();
  let current = run;
  // Stop must win even when the stream is silent. A tool call that never
  // returns (a browser wedged by a native print dialog — the live case that
  // motivated this) yields no chunk, so a loop that only re-checks
  // `cancelledRuns` between reads waits forever: the run never finishes, and
  // the per-thread lock holds every later message on that chat until the
  // queue timeout fails them. Racing each read against the run's abort signal
  // ends the run at the moment of cancel regardless of what the tool is doing;
  // the orphaned read settles on its own (or never, harmlessly) afterwards.
  const abortSignal = state.runControllers.get(run.runId)?.signal ?? null;
  const abortListener: { fn: (() => void) | null } = { fn: null };
  const aborted = new Promise<typeof RUN_ABORTED>((resolve) => {
    if (!abortSignal) return;
    if (abortSignal.aborted) {
      resolve(RUN_ABORTED);
      return;
    }
    abortListener.fn = () => resolve(RUN_ABORTED);
    abortSignal.addEventListener("abort", abortListener.fn, { once: true });
  });
  try {
    for (;;) {
      if (state.cancelledRuns.has(current.runId)) {
        await reader.cancel().catch(() => undefined);
        const cancelled = await markRunFinished(state, current, "cancelled");
        return { run: cancelled, pendingAutoApprove: null };
      }

      const next = await Promise.race([reader.read(), aborted]);
      if (next === RUN_ABORTED) {
        // Not awaited: a source stuck inside a tool call may never acknowledge
        // the cancel, and waiting on it would recreate the hang we're ending.
        void reader.cancel().catch(() => undefined);
        const cancelled = await markRunFinished(state, current, "cancelled");
        return { run: cancelled, pendingAutoApprove: null };
      }
      const { value, done } = next;
      if (done) {
        return {
          run: current,
          pendingAutoApprove: null,
        };
      }

      // Trim step-boundary bulk (replayed steps, raw request bodies, provider
      // headers) and the file bytes a tool frame carries before the chunk
      // hits the log and the live stream; control flow below keeps reading
      // the ORIGINAL chunk. See stream-chunk-trim.ts.
      const frame = frameFromChunk(trimRunStreamChunk(value));
      const chunkType = chunkTypeFromValue(value);
      // A steered message the loop just read, or the end of the loop: after
      // `finish` nothing is read any more, so what is still queued comes back.
      noteSteerRead(current.runId, value);
      if (chunkType === "finish") closeRunSteering(current.runId);
      current = await captureMastraRunId(state, current, value);
      current = await appendRunEvent(state, current, {
        type: "chunk",
        payload: frame,
      });
      current = await reportWithdrawnSteers(state, current);

      if (chunkType === "error") {
        throw new Error(extractStreamErrorMessage(value) ?? "agent stream emitted an error");
      }
      if (chunkType === "tool-call-approval" || chunkType === "tool-call-suspended") {
        // A custom tool still requesting suspension is an unsupported call,
        // not a durable waiting state. End and release the conversation.
        state.runControllers.get(current.runId)?.abort();
        void reader.cancel().catch(() => undefined);
        throw new Error("This tool requested a retired approval pause. Ask for confirmation in the conversation, then try the action in a new turn.");
      }
    }
  } finally {
    if (abortSignal && abortListener.fn) {
      abortSignal.removeEventListener("abort", abortListener.fn);
    }
    reader.releaseLock();
  }
}

function extractStreamErrorMessage(value: unknown): string | null {
  if (!isRecord(value)) return null;
  const payload = isRecord(value.payload) ? value.payload : value;
  const error = isRecord(payload.error) ? payload.error : null;
  return (
    stringValue(error?.message) ??
    stringValue(payload.message) ??
    stringValue(payload.error) ??
    null
  );
}

async function captureMastraRunId(
  state: RuntimeState,
  current: BackgroundRunRecord,
  value: unknown,
): Promise<BackgroundRunRecord> {
  if (current.mastraRunId) return current;
  if (!isRecord(value)) return current;
  const candidate =
    stringValue(value.runId) ??
    (isRecord(value.payload) ? stringValue(value.payload.runId) : null);
  if (!candidate) return current;
  state.mastraRunToRecord.set(candidate, current.runId);
  const next = await persistBackgroundRun(state, {
    ...current,
    mastraRunId: candidate,
  });
  return next;
}

// =============================================================================
// Message persistence
// =============================================================================
//
// Pure Mastra: we no longer maintain an assistant snapshot builder, write
// incremental snapshots with deterministic ids, or run a post-stream
// reconciliation persist step. Mastra's `agent.stream()` writes the user +
// assistant rows into its own memory store using its own UUIDs as part of
// normal stream lifecycle. The runtime's job is just to tee the live stream
// into the NDJSON event log for SSE replay and let Mastra own the transcript.
//
// If you find yourself adding deterministic-id writes here, that's the same
// race that produced the multi-snapshot ordering bug we just removed — stop
// and add a Mastra-side hook instead (e.g., per-message metadata via the
// `agent.stream` input shape).

async function markRunFinished(
  state: RuntimeState,
  run: BackgroundRunRecord,
  status: BackgroundRunStatus,
  lastError?: string,
): Promise<BackgroundRunRecord> {
  // Every way a run ends comes through here: take back the steers nobody
  // read and name them in the log ahead of the status that closes it.
  if (isTerminalStatus(status)) {
    closeRunSteering(run.runId);
    run = await reportWithdrawnSteers(state, run);
  }
  const now = new Date().toISOString();
  const next = await persistBackgroundRun(state, {
    ...run,
    status,
    updatedAt: now,
    finishedAt:
      status === "running" || status === "queued" || status === "waiting_approval"
        ? run.finishedAt
        : now,
    lastError,
  });
  await appendRunEvent(state, next, {
    type: status === "failed" ? "error" : status === "succeeded" ? "done" : "status",
    payload: JSON.stringify({ type: "status", status, error: lastError }),
  });
  logBackgroundRun(status === "failed" ? "error" : "info", "run finished", {
    runId: run.runId,
    status,
    error: lastError,
  });
  // Central Sentry funnel for every failure path — no-op without SENTRY_DSN.
  // A test that fails is the evaluation's result, not something to page about.
  if (status === "failed" && !isEvalBackgroundRun(run)) {
    captureRunFailure({
      runId: run.runId,
      agentSlug: run.agentSlug,
      error: lastError ?? "unknown error",
    });
  }
  // Hot-cache cleanup happens in processBackgroundRun.finally; that path
  // covers both the success and error branches uniformly.
  return next;
}

async function listQueuedBackgroundRuns(state: RuntimeState): Promise<BackgroundRunRecord[]> {
  // Fail-fast contract: only `queued` rows are eligible. No stale-detection
  // re-pick of `running` rows, and no automatic retry of `failed` rows.
  // Anything orphaned by a prior epoch was already flipped to `failed` by
  // `recoverOrphanedRuns` during boot. Expiry is the caller's job, after it
  // has picked what can start (`selectRunnableBackgroundRuns`).
  await mkdir(backgroundRunsDir(state), { recursive: true });
  const names = await readdir(backgroundRunsDir(state)).catch(() => []);
  const runs = (
    await Promise.all(
      names
        .filter((name) => name.endsWith(".json"))
        .map((name) => readBackgroundRunFile(join(backgroundRunsDir(state), name))),
    )
  ).filter((run): run is BackgroundRunRecord => Boolean(run));
  return runs
    .filter((run) => run.status === "queued")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

const ACTIVE_BACKGROUND_RUN_STATUSES = new Set(["queued", "running", "waiting_approval"]);

// Non-terminal run count. The control-plane idle sweep reads this as a final,
// authoritative gate before scaling a runtime to zero.
async function countActiveBackgroundRuns(state: RuntimeState): Promise<number> {
  await mkdir(backgroundRunsDir(state), { recursive: true });
  const names = await readdir(backgroundRunsDir(state)).catch(() => []);
  const runs = await Promise.all(
    names
      .filter((name) => name.endsWith(".json"))
      .map((name) => readBackgroundRunFile(join(backgroundRunsDir(state), name))),
  );
  return runs.filter((run) => run != null && ACTIVE_BACKGROUND_RUN_STATUSES.has(run.status)).length;
}

async function countQueuedBackgroundRuns(state: RuntimeState): Promise<number> {
  await mkdir(backgroundRunsDir(state), { recursive: true });
  const names = await readdir(backgroundRunsDir(state)).catch(() => []);
  const runs = await Promise.all(
    names
      .filter((name) => name.endsWith(".json"))
      .map((name) => readBackgroundRunFile(join(backgroundRunsDir(state), name))),
  );
  return runs.filter((run) => run?.status === "queued").length;
}

/**
 * Fail the runs a selection pass left waiting for too long. `heldLockKeys`
 * are the chats with a reply running or just picked.
 */
async function expireOverdueQueuedRuns(
  state: RuntimeState,
  waiting: BackgroundRunRecord[],
  heldLockKeys: ReadonlySet<string>,
): Promise<void> {
  const nowMs = Date.now();
  const stillQueued = new Set<string>();
  for (const run of waiting) {
    // A run whose chat is mid-reply is waiting on that reply, not on a slot:
    // note the moment so the slot clock restarts from here once the lock
    // frees, and judge it only against the long thread-wait ceiling.
    const lockKey = backgroundRunLockKey(run);
    const threadLockHeld = lockKey != null && heldLockKeys.has(lockKey);
    if (threadLockHeld) threadBlockedAt.set(run.runId, nowMs);
    const expiry = queuedRunExpiry({
      createdAtMs: Date.parse(run.createdAt),
      nowMs,
      threadLockHeld,
      lastThreadBlockedAtMs: threadBlockedAt.get(run.runId) ?? null,
      slotTimeoutMs: BACKGROUND_RUN_QUEUE_TIMEOUT_MS,
      threadWaitTimeoutMs: BACKGROUND_RUN_THREAD_WAIT_TIMEOUT_MS,
    });
    if (expiry) {
      threadBlockedAt.delete(run.runId);
      // The record was read before the pass picked its runs: a Stop that
      // landed since then already ended this one.
      const latest = await readBackgroundRun(state, run.runId);
      if (latest?.status !== "queued") continue;
      await markRunFinished(state, latest, "failed", expiry.message);
      logBackgroundRun("warn", "queued run timed out", {
        runId: run.runId,
        agentSlug: run.agentSlug,
        waitedOn: expiry.kind,
        waitedMs: expiry.waitedSeconds * 1000,
        timeoutMs:
          expiry.kind === "thread"
            ? BACKGROUND_RUN_THREAD_WAIT_TIMEOUT_MS
            : BACKGROUND_RUN_QUEUE_TIMEOUT_MS,
      });
      continue;
    }
    stillQueued.add(run.runId);
  }
  // Runs that were dispatched or ended since the last pass no longer need
  // their blocked-at note; without this sweep the map would grow with every
  // follow-up ever queued behind a busy chat.
  for (const runId of threadBlockedAt.keys()) {
    if (!stillQueued.has(runId)) threadBlockedAt.delete(runId);
  }
}

