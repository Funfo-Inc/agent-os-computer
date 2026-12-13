import { reconcileDiscussionRunById } from "@/lib/discussion/run-registry";
import { isRuntimeCrashError, notifyRunInterrupted } from "@/lib/inbox/run-interrupted";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import { reconcileTaskTicketRunById } from "@/lib/tasks/background-run-reconcile";

export const ACTIVE_RUN_STATUSES = [
  "queued",
  "running",
  "waiting_approval",
] as const;
export type ActiveRunStatus = (typeof ACTIVE_RUN_STATUSES)[number];

const TERMINAL_STATUSES = new Set([
  "succeeded",
  "failed",
  "cancelled",
  "timeout",
]);

/**
 * How long a run may sit `queued` while the runtime denies knowing it before
 * we call it dead.
 *
 * A discussion run is registered in Postgres first and handed to the runtime
 * after the response (`registerRun` / `startRun` in lib/discussion/agent-runs),
 * so between those two there is a real, healthy moment where the row exists
 * and a probe 404s. That window is milliseconds. If it lasts minutes, the
 * hand-off never happened — the invocation was killed before its `after()`
 * work ran — and nothing else will ever move this row, leaving the surface's
 * typing indicator running forever and its channel polling at the active rate.
 *
 * Ten minutes is far outside the healthy window and still well short of a
 * user noticing. Note this can only ever fire on `queued`: the first
 * successful probe moves a started run to `running` below, and that row is
 * never reaped, however long the agent takes.
 */
const QUEUED_WITHOUT_RUNTIME_GRACE_MS = 10 * 60_000;

/**
 * Whether an unprobeable run should be given up on, as opposed to kept.
 *
 * Pure, and exported for its test: the two clauses are the whole safety
 * argument for registering discussion runs before starting them, and both are
 * easy to get backwards.
 */
export function shouldReapQueuedRun(input: {
  status: string;
  createdAt: string;
  now: number;
}): boolean {
  if (input.status !== "queued") return false;
  const created = new Date(input.createdAt).getTime();
  // An unparseable timestamp is not evidence of anything — keep the row.
  if (!Number.isFinite(created)) return false;
  return input.now - created >= QUEUED_WITHOUT_RUNTIME_GRACE_MS;
}

export type ActiveRunRow = {
  id: string;
  tenant_id: string;
  session_id: string | null;
  runtime_run_id: string | null;
  status: string;
  created_at: string;
  updated_at: string;
  /** Latest explicit notice, read from the runtime; never mirrored to Postgres. */
  progress?: string | null;
};

/**
 * Project the runtime's view of each active run row back onto Supabase.
 * The runtime owns the canonical lifecycle (it writes terminal status to
 * its on-disk record the moment a stream completes), but the only path
 * that mirrors that into `background_agent_runs` on the control plane is
 * the 5-minute `startBackgroundRunSweeper`. Without this helper, the
 * sidebar's "thread is active" dot can stay green for up to 5 minutes
 * after a stream actually finished.
 *
 * Call this whenever you'd otherwise read `background_agent_runs.status`
 * to drive UI: it returns the subset of rows still active *after*
 * reconciliation, and the underlying Supabase row is patched so
 * subsequent reads (other clients, other tabs) get the fresh value too.
 *
 * Probes run in parallel and time out at 4 s each, so the worst-case
 * latency added is the slowest single probe.
 */
export async function reconcileActiveRunsAgainstRuntime<T extends ActiveRunRow>(
  rows: T[],
): Promise<T[]> {
  if (rows.length === 0) return rows;
  const admin = supabaseAdmin();
  const now = new Date().toISOString();
  const out: T[] = [];
  await Promise.all(
    rows.map(async (row) => {
      const probe = await probeRuntimeRun({
        tenantId: row.tenant_id,
        runtimeRunId: row.runtime_run_id,
      });
      if (probe.kind !== "run") {
        // Couldn't reach the runtime — keep the row optimistically so the UI
        // doesn't drop a genuinely-active run on a transient probe failure.
        // The one exception is a row that has been `queued` far longer than
        // the hand-off window: see QUEUED_WITHOUT_RUNTIME_GRACE_MS.
        if (
          !shouldReapQueuedRun({
            status: row.status,
            createdAt: row.created_at,
            now: Date.now(),
          })
        ) {
          out.push(row);
          return;
        }
        const { data: reaped } = await admin
          .from("background_agent_runs")
          .update({
            status: "failed",
            last_error: "run was never handed to the agent computer",
            updated_at: now,
            completed_at: now,
          })
          .eq("id", row.id)
          .eq("status", "queued")
          .select("id");
        // Reconcile it like any finished run: a discussion gets a note instead
        // of a typing indicator that just vanishes, and agents queued behind
        // this one get their turn (`mention-queue.ts`).
        if (reaped && reaped.length > 0) await reconcileDiscussionRunById(admin, row.id);
        return;
      }
      if (TERMINAL_STATUSES.has(probe.status)) {
        await closeActiveRun(
          admin,
          row.id,
          { status: probe.status, lastError: probe.lastError, finishedAt: probe.finishedAt },
          now,
        );
        // Terminal — drop from the active list.
        return;
      }
      if (probe.status !== row.status) {
        out.push({ ...row, status: probe.status, progress: probe.progress });
        void admin
          .from("background_agent_runs")
          .update({ status: probe.status, updated_at: now })
          .eq("id", row.id)
          .then(
            () => undefined,
            () => undefined,
          );
      } else {
        out.push({ ...row, progress: probe.progress });
      }
    }),
  );
  // Preserve the caller's display order; parallel probes complete out of order.
  const active = new Map(out.map((row) => [row.id, row]));
  return rows.flatMap((row) => {
    const current = active.get(row.id);
    return current ? [current] : [];
  });
}

/**
 * Close an active row with a terminal status, then run the reconciles that
 * hang off a finished run (the ticket's next firing, a discussion's note).
 * Returns whether this call made the transition.
 */
export async function closeActiveRun(
  admin: ReturnType<typeof supabaseAdmin>,
  runId: string,
  outcome: { status: string; lastError: string | null; finishedAt?: string },
  now: string,
): Promise<boolean> {
  // Carry the runtime's own failure reason across with the status. This
  // used to write status alone, which is why a chat run killed by an
  // agent-computer restart landed in Supabase as `failed` with
  // `last_error: null` — the runtime knew exactly why, and the control
  // plane threw it away, so nothing could ever explain the stall.
  const patch: {
    status: string;
    updated_at: string;
    completed_at: string;
    last_error?: string | null;
  } = {
    status: outcome.status,
    updated_at: now,
    // The agent computer's own finish time when it gave one: whoever closes
    // the row may be asking minutes later, and the chat shows how long a
    // turn took from this column.
    completed_at: outcome.finishedAt ?? now,
  };
  if (outcome.lastError) patch.last_error = outcome.lastError;
  else if (outcome.status === "succeeded") patch.last_error = null;

  // Constrain the write to rows still in an active status and return what
  // was actually changed. That makes the transition a compare-and-set, so
  // exactly one writer observes it even though this fast path and the
  // runtime's 5-minute sweeper race on purpose — and only that writer
  // sends the notification below.
  const { data: transitioned } = await admin
    .from("background_agent_runs")
    .update(patch)
    .eq("id", runId)
    .in("status", [...ACTIVE_RUN_STATUSES])
    .select(
      "id, tenant_id, owner_user_id, created_by, agent_id, session_id, task_ticket_id",
    );
  if (
    outcome.status === "failed" &&
    isRuntimeCrashError(outcome.lastError) &&
    transitioned &&
    transitioned.length > 0
  ) {
    await notifyRunInterrupted(admin, transitioned[0]);
  }
  await reconcileTaskTicketRunById(admin, runId);
  await reconcileDiscussionRunById(admin, runId);
  return Boolean(transitioned && transitioned.length > 0);
}

/** What the agent computer says about one run. */
export type RuntimeRunProbe =
  | { kind: "run"; status: string; lastError: string | null; progress: string | null; finishedAt?: string }
  /** The agent computer answered, and it has no record of the run. */
  | { kind: "missing" }
  /** Scaled to zero, by the provider's own instance count: nothing runs there. */
  | { kind: "asleep" }
  /** No answer that proves anything: a timeout, a 5xx, an unknown provider state. */
  | { kind: "unreachable" };

export async function probeRuntimeRun(input: {
  tenantId?: string;
  runtimeRunId: string | null;
}): Promise<RuntimeRunProbe> {
  if (!input.tenantId || !input.runtimeRunId) return { kind: "unreachable" };
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4_000);
    const { response: res } = await tenantRuntimeFetch(
      input.tenantId,
      `/admin/background-runs/${encodeURIComponent(input.runtimeRunId)}`,
      { signal: ctrl.signal },
    );
    clearTimeout(timer);
    const body = (await res.json().catch(() => null)) as
      | {
          run?: { status?: unknown; lastError?: unknown; progress?: unknown; finishedAt?: unknown };
          error?: unknown;
          asleep?: unknown;
          providerUnavailable?: unknown;
        }
      | null;
    if (!res.ok) {
      // The runtime's own answer for a run id it doesn't hold
      // (background-runs.ts). A 404 from anything in front of it is not.
      if (res.status === 404 && body?.error === "run not found") return { kind: "missing" };
      // tenantRuntimeFetch's stand-in for a runtime with zero instances. With
      // `providerUnavailable` the instance count itself couldn't be read.
      if (
        res.headers.get("X-Runtime-Asleep") === "1" &&
        body?.asleep === true &&
        body.providerUnavailable !== true
      ) {
        return { kind: "asleep" };
      }
      return { kind: "unreachable" };
    }
    const status = body?.run?.status;
    if (typeof status !== "string") return { kind: "unreachable" };
    const lastError = body?.run?.lastError;
    const finishedAt = body?.run?.finishedAt;
    return {
      kind: "run",
      status,
      progress: typeof body?.run?.progress === "string" ? body.run.progress.trim().slice(0, 1_000) || null : null,
      lastError: typeof lastError === "string" && lastError.length > 0 ? lastError : null,
      ...(typeof finishedAt === "string" && Number.isFinite(Date.parse(finishedAt)) ? { finishedAt } : {}),
    };
  } catch {
    return { kind: "unreachable" };
  }
}
