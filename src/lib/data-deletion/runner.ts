/**
 * Runs a deletion job's remaining steps (docs/data-deletion.md). No I/O of
 * its own: the steps and the job store are passed in, so the rules here
 * (order, retries, never giving up, redoing a step the check found wanting)
 * are tested without a database or an agent computer.
 */
import {
  retryDelayMs,
  stepsFor,
  type DeletionJob,
  type DeletionStep,
  type DeletionTarget,
  type StepState,
} from "./plan";

export type StepOutcome = {
  /** `pending`: progress was made and there is more to do (a long archive walk). */
  status: "done" | "skipped" | "pending";
  result?: Record<string, unknown>;
  /** A replacement target, when the step learned more ids. */
  target?: DeletionTarget;
  /** Steps to run again, when a check found something they should have removed. */
  redo?: DeletionStep[];
};

export type StepHandler = (job: DeletionJob, state: StepState | undefined) => Promise<StepOutcome>;

/**
 * A step that failed but learned something worth keeping for the retry: the
 * conversations it found before a store errored, or how far an archive walk
 * got. A plain Error loses both.
 */
export class StepFailure extends Error {
  constructor(
    message: string,
    readonly keep: { target?: DeletionTarget; result?: Record<string, unknown> } = {},
  ) {
    super(message);
    this.name = "StepFailure";
  }
}

export type JobPatch = {
  status?: DeletionJob["status"];
  steps?: DeletionJob["steps"];
  target?: DeletionTarget;
  attempts?: number;
  nextAttemptAt?: string;
  leaseUntil?: string | null;
  lastError?: string | null;
  verification?: Record<string, unknown> | null;
  completedAt?: string | null;
};

export type JobStore = {
  save(jobId: string, patch: JobPatch): Promise<void>;
};

export type RunDeps = {
  handlers: Partial<Record<DeletionStep, StepHandler>>;
  store: JobStore;
  now?: () => Date;
  /** Stop starting new work after this long; the cron picks the job up again. */
  budgetMs?: number;
};

const MAX_ROUNDS_PER_STEP = 500;

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 2000);
}

/**
 * Run until the job is done, a step fails, or the budget runs out.
 *
 * A failed step ends this attempt and schedules the next one with a growing
 * delay. Nothing marks a job as failed for good: a deletion that is owed
 * stays owed, and an overdue job is reported instead of dropped.
 */
export async function runDeletionJob(job: DeletionJob, deps: RunDeps): Promise<DeletionJob> {
  const now = deps.now ?? (() => new Date());
  const started = now().getTime();
  const outOfBudget = () => deps.budgetMs !== undefined && now().getTime() - started >= deps.budgetMs;
  const current: DeletionJob = { ...job, steps: { ...job.steps }, status: "running" };

  const steps = stepsFor(current.scope, current.target);
  let index = 0;
  let rounds = 0;
  while (index < steps.length) {
    const step = steps[index] as DeletionStep;
    const state = current.steps[step];
    if (state?.status === "done" || state?.status === "skipped") {
      index += 1;
      rounds = 0;
      continue;
    }
    if (outOfBudget() || rounds >= MAX_ROUNDS_PER_STEP) {
      // Not a failure: come straight back on the next tick.
      current.status = "pending";
      await deps.store.save(current.id, {
        status: "pending",
        steps: current.steps,
        target: current.target,
        nextAttemptAt: now().toISOString(),
        leaseUntil: null,
      });
      return current;
    }

    const handler = deps.handlers[step];
    const attempts = (state?.attempts ?? 0) + 1;
    let outcome: StepOutcome;
    try {
      if (!handler) throw new Error(`no handler for step ${step}`);
      outcome = await handler(current, state);
    } catch (error) {
      const message = errorText(error);
      const keep = error instanceof StepFailure ? error.keep : {};
      if (keep.target) current.target = keep.target;
      current.steps[step] = {
        status: "failed",
        attempts,
        error: message,
        result: keep.result ?? state?.result,
        at: now().toISOString(),
      };
      current.attempts += 1;
      current.status = "pending";
      await deps.store.save(current.id, {
        status: "pending",
        steps: current.steps,
        target: current.target,
        attempts: current.attempts,
        lastError: `${step}: ${message}`,
        nextAttemptAt: new Date(now().getTime() + retryDelayMs(current.attempts)).toISOString(),
        leaseUntil: null,
      });
      return current;
    }

    if (outcome.target) current.target = outcome.target;
    current.steps[step] = { status: outcome.status, attempts, result: outcome.result, at: now().toISOString() };

    if (outcome.redo?.length) {
      // The check found leftovers: those steps did not finish what they
      // reported. Run them again, after a delay, and check again after.
      for (const again of outcome.redo) {
        const previous = current.steps[again];
        current.steps[again] = { status: "pending", attempts: previous?.attempts ?? 0, result: previous?.result };
      }
      current.steps[step] = { status: "pending", attempts, result: outcome.result, at: now().toISOString() };
      current.attempts += 1;
      current.status = "pending";
      await deps.store.save(current.id, {
        status: "pending",
        steps: current.steps,
        target: current.target,
        attempts: current.attempts,
        lastError: `${step}: something was left behind`,
        verification: outcome.result ?? null,
        nextAttemptAt: new Date(now().getTime() + retryDelayMs(current.attempts)).toISOString(),
        leaseUntil: null,
      });
      return current;
    }

    await deps.store.save(current.id, { status: "running", steps: current.steps, target: current.target });
    if (outcome.status === "pending") {
      rounds += 1;
      continue;
    }
    index += 1;
    rounds = 0;
  }

  current.status = "done";
  const completedAt = now().toISOString();
  await deps.store.save(current.id, {
    status: "done",
    steps: current.steps,
    target: current.target,
    lastError: null,
    verification: current.steps.verify?.result ?? {},
    completedAt,
    leaseUntil: null,
  });
  return current;
}
