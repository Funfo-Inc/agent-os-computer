import "server-only";

import { deleteRuntimeAgent, deleteSupabaseAgent, purgeAgentMemoryThreads } from "@/lib/api/runtime-agents";
import { captureHandledError } from "@/lib/observability/sentry-server";
import { cloudStoragePrefixes } from "@/lib/storage/cloud-usage-core";
import { supabaseAdmin } from "@/lib/supabase/server";

import {
  cancelDeletionJob,
  claimDeletionJob,
  createDeletionJob,
  deletionJobStore,
  listDueDeletionJobs,
  listOverdueDeletionJobs,
  type CreateDeletionJobInput,
} from "./jobs";
import type { DeletionJob, DeletionTarget } from "./plan";
import { runDeletionJob } from "./runner";
import { DELETION_HANDLERS, deleteAgentCentralRows } from "./steps";

/**
 * Data deletion, as the rest of the app uses it (docs/data-deletion.md).
 *
 * A caller reads what the deletion must find BEFORE it removes anything
 * (after, the rows that named it are gone), records the job once the thing
 * itself is deleted, runs what it can right away, and leaves the rest to the
 * cron (`/api/internal/cron/data-deletion`).
 */

export { cancelDeletionJob, deleteAgentCentralRows };
export type { DeletionJob, DeletionTarget };

const PAGE = 1000;

async function tenantSlug(tenantId: string): Promise<string | null> {
  const { data } = await supabaseAdmin().from("tenants").select("slug").eq("id", tenantId).maybeSingle();
  return data?.slug ?? null;
}

/** Pages through a query: a busy agent has more rows than one page returns. */
async function allRows<T>(
  what: string,
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(`could not list ${what}: ${error.message}`);
    out.push(...(data ?? []));
    if ((data ?? []).length < PAGE) break;
  }
  return out;
}

/** Conversation ids of one agent, or of one person, on an agent computer. */
export async function listConversationIds(filter: {
  tenantId: string;
  agentId?: string;
  userId?: string;
}): Promise<string[]> {
  const rows = await allRows("conversations", (from, to) => {
    let query = supabaseAdmin().from("chat_sessions").select("id").eq("tenant_id", filter.tenantId);
    if (filter.agentId) query = query.eq("agent_id", filter.agentId);
    if (filter.userId) query = query.eq("user_id", filter.userId);
    return query.order("id", { ascending: true }).range(from, to);
  });
  return rows.map((row) => row.id);
}

async function listAgentRunIds(tenantId: string, agentId: string): Promise<string[]> {
  const rows = await allRows("runs", (from, to) =>
    supabaseAdmin()
      .from("background_agent_runs")
      .select("runtime_run_id")
      .eq("tenant_id", tenantId)
      .eq("agent_id", agentId)
      .order("id", { ascending: true })
      .range(from, to),
  );
  return [...new Set(rows.map((row) => row.runtime_run_id).filter((id): id is string => typeof id === "string" && id.length > 0))];
}

/**
 * What an agent's deletion must still be able to find once its rows are
 * gone. Read this FIRST, while they exist: its conversations and runs are
 * only known through them.
 */
export async function agentDeletionTarget(input: {
  tenantId: string;
  agentSlug: string;
  includeShared?: boolean;
}): Promise<DeletionTarget> {
  const { data: agent, error } = await supabaseAdmin()
    .from("agents")
    .select("id")
    .eq("tenant_id", input.tenantId)
    .eq("slug", input.agentSlug)
    .maybeSingle();
  if (error) throw new Error(`agent lookup failed: ${error.message}`);
  const target: DeletionTarget = {
    tenantId: input.tenantId,
    tenantSlug: (await tenantSlug(input.tenantId)) ?? undefined,
    agentSlug: input.agentSlug,
    agentId: agent?.id,
    includeShared: input.includeShared,
  };
  if (agent?.id) {
    target.threadIds = await listConversationIds({ tenantId: input.tenantId, agentId: agent.id });
    target.runIds = await listAgentRunIds(input.tenantId, agent.id);
  }
  return target;
}

export type AgentDeleteOutcome =
  | {
      ok: true;
      /** False when the agent computer is too old to delete agents (the row is still removed). */
      deleted: boolean;
      /** `pending`: the agent is gone from the app and the rest is being cleaned up. */
      cleanup: "done" | "pending";
      /** Null when the deletion could not be recorded (logged as an error). */
      jobId: string | null;
    }
  | { ok: false; status: number; error: string };

/**
 * Delete an agent and everything it left: the one path every delete goes
 * through (the agent's own delete, "Remove from team", a member leaving).
 *
 * The agent itself is deleted synchronously, as before: if the agent computer
 * cannot be reached, nothing is deleted and the caller reports the failure.
 * Once it is gone, the rest (memory, files, run logs, activity records,
 * leftover rows, archives) is owed, and the job keeps at it until a final
 * check finds nothing.
 */
export async function deleteAgentWithCleanup(input: {
  tenantId: string;
  agentSlug: string;
  requestedBy?: string | null;
  reason?: string;
  /** How long this request may spend on the cleanup before leaving it to the cron. */
  budgetMs?: number;
  /**
   * What to do when the agent computer is too old to delete agents. The
   * agent's own delete has always dropped the app's row anyway (true, the
   * default); a caller that reports per-agent results wants the failure.
   */
  allowUnsupported?: boolean;
}): Promise<AgentDeleteOutcome> {
  let target: DeletionTarget;
  try {
    target = await agentDeletionTarget(input);
  } catch (error) {
    return { ok: false, status: 500, error: error instanceof Error ? error.message : String(error) };
  }

  const deleted = await deleteRuntimeAgent(input.tenantId, input.agentSlug);
  if (!deleted.ok && !(deleted.notSupported && input.allowUnsupported !== false)) {
    return { ok: false, status: deleted.status ?? 502, error: deleted.error };
  }
  if (!deleted.ok) {
    // The agent is still on its (very old) agent computer. Do what this path
    // always did there and no more: its tasks and runs are a living agent's.
    await purgeAgentMemoryThreads(input.tenantId, input.agentSlug).catch(() => undefined);
    await deleteSupabaseAgent(input.tenantId, input.agentSlug).catch(() => undefined);
    return { ok: true, deleted: false, cleanup: "pending", jobId: null };
  }

  // The job is recorded only now. A job that existed before the agent was
  // really gone could, if this request died here, be picked up by the cron
  // and delete the conversations of an agent that still exists.
  const job: DeletionJob | null = await createDeletionJob({
    tenantId: input.tenantId,
    tenantSlug: target.tenantSlug,
    scope: "agent",
    reason: input.reason ?? "agent_deleted",
    target,
    requestedBy: input.requestedBy,
    leased: true,
  }).catch((error) => {
    // Never block the delete on the record. This is the one place a
    // deletion can go unrecorded, so say so loudly.
    console.error(`[data-deletion] could not record the deletion of ${input.agentSlug}`, error);
    captureHandledError(error, { route: "data-deletion:agent", tags: { agent_slug: input.agentSlug } });
    return null;
  });

  // An agent computer that predates the deletion route still has this one;
  // it reads `chat_sessions`, so it runs before those rows go.
  await purgeAgentMemoryThreads(input.tenantId, input.agentSlug).catch(() => undefined);

  // The agent leaves the app now. The job runs the same deletes again and
  // finishes whatever fails here.
  try {
    if (target.agentId) await deleteAgentCentralRows({ tenantId: input.tenantId, agentId: target.agentId });
    else await deleteSupabaseAgent(input.tenantId, input.agentSlug);
  } catch (error) {
    console.warn(`[data-deletion] agent row delete failed for ${input.agentSlug}; the job will retry`, error);
  }

  // An unrecorded deletion has no job to run.
  if (!job) return { ok: true, deleted: true, cleanup: "pending", jobId: null };

  const after = await runDeletionNow(job, input.budgetMs ?? 20_000);
  return { ok: true, deleted: true, cleanup: after.status === "done" ? "done" : "pending", jobId: job.id };
}

/** Record a deletion of any scope. The cron runs it unless the caller does. */
export async function enqueueDeletion(input: CreateDeletionJobInput): Promise<DeletionJob> {
  const tenantSlugValue =
    input.tenantSlug ?? input.target.tenantSlug ?? (input.tenantId ? await tenantSlug(input.tenantId) : null);
  return createDeletionJob({
    ...input,
    tenantSlug: tenantSlugValue,
    target: { ...input.target, tenantId: input.target.tenantId ?? input.tenantId ?? undefined },
  });
}

/**
 * Record that a deleted agent computer's cloud storage must end up empty.
 * Call it before the tenant row is deleted (the slug is needed for the
 * archive prefixes); the row survives the tenant.
 */
export async function enqueueTenantStorageDeletion(input: {
  tenantId: string;
  tenantSlug: string | null;
  requestedBy?: string | null;
}): Promise<DeletionJob> {
  const prefixes = input.tenantSlug
    ? cloudStoragePrefixes(input.tenantId, input.tenantSlug)
    : // Without a slug only the prefixes keyed by the tenant id can be known.
      cloudStoragePrefixes(input.tenantId, "").filter((prefix) => prefix.includes(input.tenantId));
  return createDeletionJob({
    tenantId: input.tenantId,
    tenantSlug: input.tenantSlug,
    scope: "tenant",
    reason: "tenant_deleted",
    target: { tenantId: input.tenantId, tenantSlug: input.tenantSlug ?? undefined, storagePrefixes: prefixes },
    requestedBy: input.requestedBy,
    leased: true,
  });
}

/** Run a job the caller holds the lease on. Never throws: what is left is the cron's. */
export async function runDeletionNow(job: DeletionJob, budgetMs: number): Promise<DeletionJob> {
  try {
    return await runDeletionJob(job, { handlers: DELETION_HANDLERS, store: deletionJobStore, budgetMs });
  } catch (error) {
    // Saving progress failed. Free the job so the cron can take it.
    console.error(`[data-deletion] job ${job.id} could not be saved`, error);
    await deletionJobStore
      .save(job.id, { status: "pending", leaseUntil: null, nextAttemptAt: new Date().toISOString() })
      .catch(() => undefined);
    return { ...job, status: "pending" };
  }
}

export type DeletionSweepResult = {
  ran: number;
  done: number;
  pending: number;
  overdue: number;
};

/**
 * The cron's pass: run every due job, then report the ones past their
 * deadline. An overdue deletion is something we owe a person, so it is an
 * error, not a log line.
 */
export async function runDueDeletionJobs(options: { limit?: number; budgetMs?: number } = {}): Promise<DeletionSweepResult> {
  const budgetMs = options.budgetMs ?? 240_000;
  const started = Date.now();
  const result: DeletionSweepResult = { ran: 0, done: 0, pending: 0, overdue: 0 };
  for (const jobId of await listDueDeletionJobs(options.limit ?? 10)) {
    const left = budgetMs - (Date.now() - started);
    if (left < 10_000) break;
    const job = await claimDeletionJob(jobId);
    if (!job) continue;
    const after = await runDeletionNow(job, left);
    result.ran += 1;
    if (after.status === "done") result.done += 1;
    else result.pending += 1;
  }
  const overdue = await listOverdueDeletionJobs();
  result.overdue = overdue.length;
  for (const job of overdue) {
    captureHandledError(
      new Error(
        `data deletion overdue: ${job.scope} (${job.reason}) for ${job.tenantSlug ?? "a deleted agent computer"}, due ${job.dueAt}: ${job.lastError ?? "no error recorded"}`,
      ),
      { route: "/api/internal/cron/data-deletion", tags: { deletion_job: job.id, deletion_scope: job.scope } },
    );
  }
  return result;
}
