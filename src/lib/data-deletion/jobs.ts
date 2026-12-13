import "server-only";

import type { Database, Json } from "@/lib/supabase/types";
import { supabaseAdmin } from "@/lib/supabase/server";

import {
  deletionDueAt,
  type DeletionJob,
  type DeletionScope,
  type DeletionTarget,
} from "./plan";
import type { JobPatch, JobStore } from "./runner";

/**
 * The `data_deletion_jobs` table (docs/data-deletion.md): create, lease,
 * save progress. A lease keeps a request and the cron from running the same
 * job at once; it is a plain timestamp, so a crashed runner frees the job by
 * doing nothing.
 */

const LEASE_MS = 10 * 60 * 1000;

type Row = {
  id: string;
  tenant_id: string | null;
  tenant_slug: string | null;
  scope: string;
  reason: string;
  target: Json;
  status: string;
  steps: Json;
  attempts: number;
  due_at: string;
  created_at: string;
};

const COLUMNS = "id, tenant_id, tenant_slug, scope, reason, target, status, steps, attempts, due_at, created_at";

function toJob(row: Row): DeletionJob {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    tenantSlug: row.tenant_slug,
    scope: row.scope as DeletionScope,
    reason: row.reason,
    target: (row.target ?? {}) as DeletionTarget,
    status: row.status as DeletionJob["status"],
    steps: (row.steps ?? {}) as DeletionJob["steps"],
    attempts: row.attempts,
    dueAt: row.due_at,
    createdAt: row.created_at,
  };
}

export type CreateDeletionJobInput = {
  tenantId: string | null;
  tenantSlug?: string | null;
  scope: DeletionScope;
  reason: string;
  target: DeletionTarget;
  requestedBy?: string | null;
  /** Create it already leased to the caller, who runs it right away. */
  leased?: boolean;
};

export async function createDeletionJob(input: CreateDeletionJobInput): Promise<DeletionJob> {
  const now = new Date();
  const { data, error } = await supabaseAdmin()
    .from("data_deletion_jobs")
    .insert({
      tenant_id: input.tenantId,
      tenant_slug: input.tenantSlug ?? input.target.tenantSlug ?? null,
      scope: input.scope,
      reason: input.reason,
      target: input.target as unknown as Json,
      requested_by: input.requestedBy ?? null,
      due_at: deletionDueAt(input.reason, now).toISOString(),
      lease_until: input.leased ? new Date(now.getTime() + LEASE_MS).toISOString() : null,
    })
    .select(COLUMNS)
    .single();
  if (error || !data) throw new Error(`could not record the deletion: ${error?.message ?? "no row"}`);
  return toJob(data as Row);
}

export async function loadDeletionJob(jobId: string): Promise<DeletionJob | null> {
  const { data, error } = await supabaseAdmin()
    .from("data_deletion_jobs")
    .select(COLUMNS)
    .eq("id", jobId)
    .maybeSingle();
  if (error) throw new Error(`could not load deletion job ${jobId}: ${error.message}`);
  return data ? toJob(data as Row) : null;
}

/**
 * Take the lease, or return null when someone else holds it. The update is
 * conditional on the lease being free, so two runners cannot both win.
 */
export async function claimDeletionJob(jobId: string, now: Date = new Date()): Promise<DeletionJob | null> {
  const nowIso = now.toISOString();
  const { data, error } = await supabaseAdmin()
    .from("data_deletion_jobs")
    .update({ lease_until: new Date(now.getTime() + LEASE_MS).toISOString(), updated_at: nowIso })
    .eq("id", jobId)
    .in("status", ["pending", "running"])
    .or(`lease_until.is.null,lease_until.lt.${nowIso}`)
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw new Error(`could not claim deletion job ${jobId}: ${error.message}`);
  return data ? toJob(data as Row) : null;
}

/** Jobs whose next attempt is due and that nobody is running. */
export async function listDueDeletionJobs(limit: number, now: Date = new Date()): Promise<string[]> {
  const nowIso = now.toISOString();
  const { data, error } = await supabaseAdmin()
    .from("data_deletion_jobs")
    .select("id")
    .in("status", ["pending", "running"])
    .lte("next_attempt_at", nowIso)
    .or(`lease_until.is.null,lease_until.lt.${nowIso}`)
    .order("next_attempt_at", { ascending: true })
    .limit(limit);
  if (error) throw new Error(`could not list deletion jobs: ${error.message}`);
  return (data ?? []).map((row) => row.id);
}

/** Jobs past their deadline that are not done: someone is owed a deletion. */
export async function listOverdueDeletionJobs(now: Date = new Date()): Promise<
  Array<{ id: string; scope: string; reason: string; tenantSlug: string | null; dueAt: string; lastError: string | null }>
> {
  const { data, error } = await supabaseAdmin()
    .from("data_deletion_jobs")
    .select("id, scope, reason, tenant_slug, due_at, last_error")
    .in("status", ["pending", "running"])
    .lt("due_at", now.toISOString())
    .order("due_at", { ascending: true })
    .limit(50);
  if (error) throw new Error(`could not list overdue deletion jobs: ${error.message}`);
  return (data ?? []).map((row) => ({
    id: row.id,
    scope: row.scope,
    reason: row.reason,
    tenantSlug: row.tenant_slug,
    dueAt: row.due_at,
    lastError: row.last_error,
  }));
}

/** Is another deletion on this agent computer being run right now? */
export async function anotherJobRunning(tenantId: string, exceptJobId: string, now: Date = new Date()): Promise<boolean> {
  const { count, error } = await supabaseAdmin()
    .from("data_deletion_jobs")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .neq("id", exceptJobId)
    .in("status", ["pending", "running"])
    .gt("lease_until", now.toISOString());
  if (error) throw new Error(`could not check for other deletions: ${error.message}`);
  return (count ?? 0) > 0;
}

export async function cancelDeletionJob(jobId: string, why: string): Promise<void> {
  const { error } = await supabaseAdmin()
    .from("data_deletion_jobs")
    .update({ status: "cancelled", last_error: why.slice(0, 2000), lease_until: null, updated_at: new Date().toISOString() })
    .eq("id", jobId);
  if (error) throw new Error(`could not cancel deletion job ${jobId}: ${error.message}`);
}

export const deletionJobStore: JobStore = {
  async save(jobId: string, patch: JobPatch): Promise<void> {
    const update: Database["public"]["Tables"]["data_deletion_jobs"]["Update"] = { updated_at: new Date().toISOString() };
    if (patch.status !== undefined) update.status = patch.status;
    if (patch.steps !== undefined) update.steps = patch.steps as unknown as Json;
    if (patch.target !== undefined) update.target = patch.target as unknown as Json;
    if (patch.attempts !== undefined) update.attempts = patch.attempts;
    if (patch.nextAttemptAt !== undefined) update.next_attempt_at = patch.nextAttemptAt;
    if (patch.leaseUntil !== undefined) update.lease_until = patch.leaseUntil;
    // Each saved step renews the lease, so a long job (many archive days)
    // is not taken by a second runner halfway through.
    else if (patch.status === "running") update.lease_until = new Date(Date.now() + LEASE_MS).toISOString();
    if (patch.lastError !== undefined) update.last_error = patch.lastError;
    if (patch.verification !== undefined) update.verification = patch.verification as unknown as Json;
    if (patch.completedAt !== undefined) update.completed_at = patch.completedAt;
    const { error } = await supabaseAdmin().from("data_deletion_jobs").update(update).eq("id", jobId);
    if (error) throw new Error(`could not save deletion job ${jobId}: ${error.message}`);
  },
};
