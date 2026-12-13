import {
  ACTIVE_RUN_STATUSES,
  closeActiveRun,
  probeRuntimeRun,
  type RuntimeRunProbe,
} from "@/lib/api/background-runs-reconcile";
import { supabaseAdmin } from "@/lib/supabase/server";
import { reconcileTaskTicketRunById } from "@/lib/tasks/background-run-reconcile";
import { releaseOrphanedTicketLock } from "@/lib/tasks/run-due-agent-tickets";

/**
 * The control plane's own check on runs it still thinks are going
 * (`/api/internal/cron/stale-run-sweep`, every five minutes).
 *
 * Every other path that closes a `background_agent_runs` row needs someone
 * watching: the stream reader started with the run (its first ~13 minutes),
 * the agent computer's own sweeper (every 5 minutes, for runs it touched in
 * the last hour), or a page that probes active runs as it loads. When all of
 * them miss a run's end, the row stays active for good, and one such row
 * blocks three things: its task stays locked `running`, so the schedule
 * silently stops firing; the idle sweep never puts the agent computer to
 * sleep; and image rollouts skip it (one agent computer, twice in 2026-08).
 *
 * So: ask the agent computer about every run that has been quiet for 15
 * minutes and close the ones that are over, then free task locks that no run
 * is left to free.
 */

/** Quiet this long before the sweep asks. Far outside any hand-off window. */
export const STALE_RUN_MS = 15 * 60_000;
/** A lock this old with no run behind it was orphaned by a dying enqueue. */
export const ORPHANED_LOCK_MS = 15 * 60_000;
const RUN_BATCH = 100;
const LOCK_BATCH = 100;
const PARALLEL = 10;
/** The lock time comes from the app server's clock, a run's `created_at` from Postgres's. */
const CLOCK_SKEW_MS = 60_000;

const TERMINAL_STATUSES = new Set(["succeeded", "failed", "cancelled", "timeout"]);

export const MISSING_RUN_ERROR = "The agent computer has no record of this run.";
export const ASLEEP_RUN_ERROR = "The agent computer went to sleep before this run finished.";
export const ORPHANED_LOCK_MESSAGE = "This run never started on the agent computer, so the task was unlocked.";

export type StaleRunVerdict =
  | { close: false }
  | { close: true; status: string; lastError: string | null; finishedAt?: string };

/** What to do with a quiet run, given the agent computer's answer. */
export function staleRunVerdict(probe: RuntimeRunProbe): StaleRunVerdict {
  switch (probe.kind) {
    case "run":
      // Still going (a long tool call is quiet, not stuck): leave it.
      return TERMINAL_STATUSES.has(probe.status)
        ? {
            close: true,
            status: probe.status,
            lastError: probe.lastError,
            ...(probe.finishedAt ? { finishedAt: probe.finishedAt } : {}),
          }
        : { close: false };
    case "missing":
      return { close: true, status: "failed", lastError: MISSING_RUN_ERROR };
    case "asleep":
      // Zero instances: nothing is running there, whatever the row says.
      return { close: true, status: "failed", lastError: ASLEEP_RUN_ERROR };
    case "unreachable":
      return { close: false };
  }
}

export type LockedTicketRun = { status: string; reconciled: boolean };

/**
 * What to do with a task still locked `running`, given the newest run created
 * since the lock was taken (null when none was).
 */
export function lockedTicketVerdict(run: LockedTicketRun | null): "keep" | "reconcile" | "release" {
  if (!run) return "release";
  // Still active: the run half of the sweep watches it.
  if (!TERMINAL_STATUSES.has(run.status)) return "keep";
  // A reconciled run has moved its ticket on already; this lock is stray.
  return run.reconciled ? "release" : "reconcile";
}

export type StaleRunSweepResult = {
  probed: number;
  closed: number;
  locks: number;
  reconciled: number;
  released: number;
};

export async function sweepStaleRuns(now = Date.now()): Promise<StaleRunSweepResult> {
  const admin = supabaseAdmin();
  const result: StaleRunSweepResult = { probed: 0, closed: 0, locks: 0, reconciled: 0, released: 0 };
  const nowIso = new Date(now).toISOString();

  const { data: runs, error: runsError } = await admin
    .from("background_agent_runs")
    .select("id, tenant_id, runtime_run_id")
    .in("status", [...ACTIVE_RUN_STATUSES])
    .not("runtime_run_id", "is", null)
    .lt("updated_at", new Date(now - STALE_RUN_MS).toISOString())
    // Newest first: rows on an agent computer that never answers stay in the
    // set for good, and they must not crowd out the ones that will close.
    .order("updated_at", { ascending: false })
    .limit(RUN_BATCH);
  if (runsError) throw new Error(runsError.message);

  // One tenant's runs go one at a time: the first probe pays for the
  // agent computer's provider status read and the rest reuse it.
  const byTenant = new Map<string, { id: string; runtime_run_id: string | null }[]>();
  for (const run of runs ?? []) {
    byTenant.set(run.tenant_id, [...(byTenant.get(run.tenant_id) ?? []), run]);
  }
  await inBatches([...byTenant], PARALLEL, async ([tenantId, tenantRuns]) => {
    for (const run of tenantRuns) {
      const verdict = staleRunVerdict(await probeRuntimeRun({ tenantId, runtimeRunId: run.runtime_run_id }));
      result.probed += 1;
      if (verdict.close && (await closeActiveRun(admin, run.id, verdict, nowIso))) result.closed += 1;
    }
  });

  const { data: tickets, error: ticketsError } = await admin
    .from("task_tickets")
    .select("id, tenant_id, trigger_kind, cron, last_run_at, assignee_agent_id")
    .eq("run_status", "running")
    .not("last_run_at", "is", null)
    .lt("last_run_at", new Date(now - ORPHANED_LOCK_MS).toISOString())
    .order("last_run_at", { ascending: true })
    .limit(LOCK_BATCH);
  if (ticketsError) throw new Error(ticketsError.message);

  await inBatches(tickets ?? [], PARALLEL, async (ticket) => {
    const lockedAt = ticket.last_run_at as string;
    result.locks += 1;
    const { data: newest } = await admin
      .from("background_agent_runs")
      .select("id, status, metadata")
      .eq("trigger_kind", "task_ticket")
      .eq("task_ticket_id", ticket.id)
      .gte("created_at", new Date(Date.parse(lockedAt) - CLOCK_SKEW_MS).toISOString())
      .order("created_at", { ascending: false })
      .limit(1);
    const run = newest?.[0] ?? null;
    const verdict = lockedTicketVerdict(
      run ? { status: run.status, reconciled: isReconciled(run.metadata) } : null,
    );
    if (verdict === "reconcile" && run && (await reconcileTaskTicketRunById(admin, run.id))) {
      result.reconciled += 1;
    } else if (
      verdict === "release" &&
      (await releaseOrphanedTicketLock(
        admin,
        { ...ticket, last_run_at: lockedAt },
        ORPHANED_LOCK_MESSAGE,
      ))
    ) {
      result.released += 1;
    }
  });

  return result;
}

function isReconciled(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== "object") return false;
  const task = (metadata as { task_ticket?: unknown }).task_ticket;
  return Boolean(task && typeof task === "object" && typeof (task as { reconciled_at?: unknown }).reconciled_at === "string");
}

async function inBatches<T>(items: T[], size: number, work: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(work));
  }
}
