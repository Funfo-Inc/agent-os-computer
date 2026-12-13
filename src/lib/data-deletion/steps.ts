import "server-only";

import { deleteObject, listObjects, presignGet, presignPut } from "@/lib/r2/client";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";
import { listAllStorageObjects } from "@/lib/storage/cloud-usage-core";
import { purgeStoragePrefixes } from "@/lib/storage/purge-prefixes";
import { supabaseAdmin } from "@/lib/supabase/server";

import { anotherJobRunning } from "./jobs";
import {
  AGENT_SHARED_TABLES,
  AGENT_SLUG_TABLES,
  agentScopedSecretKeys,
  agentSecretSegment,
  archiveDayBefore,
  conversationRowIds,
  remainingStores,
  runtimeMode,
  runtimeSelector,
  withFoundIds,
  type DeletionJob,
  type DeletionStep,
  type DeletionTarget,
  type RuntimeSelector,
} from "./plan";
import { StepFailure, type StepHandler, type StepOutcome } from "./runner";

/**
 * The steps of a deletion job (docs/data-deletion.md). Each one is safe to
 * run again: it deletes what it still finds and reports a failure by
 * throwing, so the runner retries it instead of recording a deletion that
 * did not happen.
 */

const RUNTIME_TIMEOUT_MS = 240_000;
const ID_CHUNK = 200;
/** Trace ids one archive day hands to the next (runs that cross midnight UTC). */
const MAX_CARRIED_TRACES = 5_000;

type RuntimeReport = {
  ok?: boolean;
  mode?: string;
  /** An agent has this slug on the agent computer right now. */
  agentExists?: boolean;
  threadIds?: string[];
  runIds?: string[];
  stores?: Record<string, { found?: number; removed?: number }>;
  errors?: string[];
};

function chunks<T>(items: readonly T[], size = ID_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * The agent computer this job works on, or null once it has been deleted
 * (the foreign key nulls `tenant_id`; the target still names it, on purpose,
 * so a `tenant` job can find its storage). A job whose computer is gone has
 * nothing left to do there: deleting the computer took it all.
 */
function tenantOf(job: DeletionJob): string | null {
  return job.tenantId;
}

async function callRuntime(tenantId: string, mode: string, selector: RuntimeSelector): Promise<RuntimeReport> {
  try {
    return await tenantRuntimeApi<RuntimeReport>(tenantId, "/admin/data-deletion", {
      method: "POST",
      body: JSON.stringify({ mode, selector }),
      signal: AbortSignal.timeout(RUNTIME_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof RuntimeHttpError && error.status === 404) {
      throw new Error("this agent computer needs an update before it can delete this data");
    }
    throw error;
  }
}

function isAgentExists(error: unknown): boolean {
  return error instanceof RuntimeHttpError && error.status === 409 && /agent_exists/.test(error.bodyText ?? "");
}

/**
 * Has an agent taken the deleted agent's slug? A person removes a specialist
 * and adds it back; the new one gets the same slug. From then on "everything
 * filed under this slug" is the new agent's data, and the job may only touch
 * what it recorded for the old one.
 *
 * A row in `agents` is only a hint, whichever id it has. The same id proves
 * nothing: adding an agent upserts on the slug, so if the old row was never
 * deleted the new agent wears it. Another id may be a stale mirror row. So
 * when any row has the slug, the agent computer is asked whether an agent
 * with that slug exists there now; its stored record is the truth. No row
 * means nothing to ask about.
 */
async function slugInUse(job: DeletionJob): Promise<boolean> {
  if (job.scope !== "agent") return false;
  if (job.target.slugInUse) return true;
  const tenantId = tenantOf(job);
  const slug = job.target.agentSlug;
  if (!tenantId || !slug) return false;
  const { data, error } = await supabaseAdmin()
    .from("agents")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("slug", slug);
  if (error) throw new Error(`agent lookup failed: ${error.message}`);
  if ((data ?? []).length === 0) return false;
  const report = await callRuntime(tenantId, "plan", { agentSlug: slug });
  return report.agentExists === true;
}

/** The target with the "slug is in use" mark, when it was just learned. */
function marked(job: DeletionJob, inUse: boolean): DeletionTarget | undefined {
  return inUse && !job.target.slugInUse ? { ...job.target, slugInUse: true } : undefined;
}

// ── runtime: everything on the agent computer ────────────────────────────

const runtimeStep: StepHandler = async (job, state) => {
  const tenantId = tenantOf(job);
  if (!tenantId) return { status: "skipped", result: { reason: "the agent computer is gone" } };

  // A disconnect keeps the agent, and its slug is the scope.
  let bySlug = job.scope === "connection" || (job.scope === "agent" && !job.target.slugInUse);
  let selector = runtimeSelector(job.scope, job.target, { bySlug });
  if (!selector) return { status: "skipped", result: { reason: "nothing recorded to delete" } };
  const mode = runtimeMode(job.scope);

  // First round: only look, and record what was found. The archives are
  // rewritten by conversation and run id, and those records are the first
  // thing the purge removes from the agent computer.
  if (!state?.result?.planned) {
    const plan = await callRuntime(tenantId, "plan", selector);
    // When an agent has the slug, the agent computer looked only at the ids
    // we sent: nothing of the new agent's comes back to be folded in.
    const inUse = job.scope === "agent" && plan.agentExists === true;
    return {
      status: "pending",
      result: { planned: true, found: plan.stores ?? {} },
      target: { ...withFoundIds(job.target, plan), ...(inUse ? { slugInUse: true } : {}) },
    };
  }

  let report: RuntimeReport;
  let target = job.target;
  try {
    report = await callRuntime(tenantId, mode, selector);
  } catch (error) {
    if (!(job.scope === "agent" && bySlug && isAgentExists(error))) throw error;
    // An agent took the slug between the look and the purge.
    bySlug = false;
    target = { ...target, slugInUse: true };
    selector = runtimeSelector(job.scope, target, { bySlug });
    if (!selector) {
      return { status: "skipped", result: { reason: "an agent has this slug and nothing was recorded for the deleted one" }, target };
    }
    report = await callRuntime(tenantId, mode, selector);
  }

  // Ids found by slug are only folded in when the slug was ours to search.
  if (bySlug || job.scope !== "agent") target = withFoundIds(target, report);
  const result = { planned: true, bySlug, stores: report.stores ?? {} };
  if (report.errors?.length) {
    throw new StepFailure(report.errors.join("; "), { target, result });
  }
  return { status: "done", result, target };
};

// ── runtime_secrets: the agent's own keys ────────────────────────────────

type SecretRow = { namespace?: string; key?: string };

const runtimeSecretsStep: StepHandler = async (job) => {
  const tenantId = tenantOf(job);
  const slug = job.target.agentSlug;
  if (!tenantId || !slug) return { status: "skipped", result: { reason: "no agent" } };
  const inUse = await slugInUse(job);
  if (inUse) return { status: "skipped", result: { reason: "an agent has this slug" }, target: marked(job, inUse) };

  // Key names fold the slug (`my-bot` and `my_bot` both give `MY_BOT`), so a
  // live agent can share the deleted one's key names. Leave those alone.
  const segment = agentSecretSegment(slug);
  const { data: others, error } = await supabaseAdmin()
    .from("agents")
    .select("id, slug")
    .eq("tenant_id", tenantId);
  if (error) throw new Error(`agent lookup failed: ${error.message}`);
  const shared = (others ?? []).some(
    (row) => row.id !== job.target.agentId && agentSecretSegment(row.slug) === segment,
  );
  if (shared) return { status: "skipped", result: { reason: "another agent uses these key names" } };

  const listing = await tenantRuntimeApi<{ secrets?: SecretRow[] }>(tenantId, "/admin/secrets/runtime", {
    passive: false,
  });
  const byNamespace = new Map<string, string[]>();
  for (const row of listing.secrets ?? []) {
    if (typeof row.key !== "string" || typeof row.namespace !== "string") continue;
    // Website sign-ins are named differently (`BROWSER_CRED__<SLUG>__<LABEL>`)
    // and were already purged, fail-closed, when the agent was deleted.
    if (row.namespace === "browser") continue;
    if (agentScopedSecretKeys([row.key], slug).length === 0) continue;
    byNamespace.set(row.namespace, [...(byNamespace.get(row.namespace) ?? []), row.key]);
  }
  let purged = 0;
  for (const [namespace, keys] of byNamespace) {
    await tenantRuntimeApi(tenantId, "/admin/secrets/runtime", {
      method: "PUT",
      body: JSON.stringify({
        namespace,
        patch: Object.fromEntries(keys.map((key) => [key, null])),
        source: "data-deletion",
      }),
    });
    purged += keys.length;
  }
  return { status: "done", result: { purged } };
};

// ── central_rows: what the database keeps ────────────────────────────────

/**
 * Delete an agent's row and everything that hangs off it. Exported because
 * the delete paths run it right after the agent is deleted (it must leave the
 * app at once), when the row is certainly the deleted agent's. The job runs
 * it again only while no agent has the slug.
 */
export async function deleteAgentCentralRows(input: {
  tenantId: string;
  agentId: string;
}): Promise<{ tasksUnassigned: number; runsDeleted: number; agentDeleted: boolean }> {
  const admin = supabaseAdmin();
  // A task assigned to the agent would block the delete: the foreign key
  // nulls `assignee_agent_id`, and the row's check then rejects an agent task
  // with no agent. Hand such tasks back to "unassigned" first.
  const { count: tasksUnassigned, error: taskError } = await admin
    .from("task_tickets")
    .update(
      { assignee_agent_id: null, assignee_type: "user", trigger_kind: "schedule", watch_folder_id: null },
      { count: "exact" },
    )
    .eq("tenant_id", input.tenantId)
    .eq("assignee_agent_id", input.agentId);
  if (taskError) throw new Error(`could not unassign the agent's tasks: ${taskError.message}`);

  // Runs outside a conversation (tasks) only lose their agent link on the
  // cascade and would stay, with their error text and metadata.
  const { count: runsDeleted, error: runError } = await admin
    .from("background_agent_runs")
    .delete({ count: "exact" })
    .eq("tenant_id", input.tenantId)
    .eq("agent_id", input.agentId);
  if (runError) throw new Error(`could not delete the agent's runs: ${runError.message}`);

  const { count: agents, error: agentError } = await admin
    .from("agents")
    .delete({ count: "exact" })
    .eq("tenant_id", input.tenantId)
    .eq("id", input.agentId);
  if (agentError) throw new Error(`could not delete the agent: ${agentError.message}`);
  return { tasksUnassigned: tasksUnassigned ?? 0, runsDeleted: runsDeleted ?? 0, agentDeleted: (agents ?? 0) > 0 };
}

async function deleteSlugRows(tenantId: string, slug: string): Promise<Record<string, number>> {
  const admin = supabaseAdmin();
  const counts: Record<string, number> = {};
  for (const table of AGENT_SLUG_TABLES) {
    const { count, error } = await admin
      .from(table)
      .delete({ count: "exact" })
      .eq("tenant_id", tenantId)
      .eq("agent_slug", slug);
    if (error) throw new Error(`could not delete ${table}: ${error.message}`);
    if (count) counts[table] = count;
  }
  return counts;
}

async function deleteSharedRows(tenantId: string, slug: string): Promise<Record<string, number>> {
  const admin = supabaseAdmin();
  const counts: Record<string, number> = {};
  for (const table of AGENT_SHARED_TABLES) {
    const { data, error } = await admin
      .from(table)
      .select("id, r2_key")
      .eq("tenant_id", tenantId)
      .eq("agent_slug", slug);
    if (error) throw new Error(`could not list ${table}: ${error.message}`);
    for (const row of data ?? []) {
      // Bytes first: once the row is gone nothing remembers the key.
      if (row.r2_key) await deleteObject(row.r2_key);
      const { error: rowError } = await admin.from(table).delete().eq("id", row.id);
      if (rowError) throw new Error(`could not delete ${table}: ${rowError.message}`);
      counts[table] = (counts[table] ?? 0) + 1;
    }
  }
  return counts;
}

async function deleteConversationRows(tenantId: string, sessionIds: readonly string[]): Promise<Record<string, number>> {
  const admin = supabaseAdmin();
  const counts = { pending_approvals: 0, chat_sessions: 0 };
  for (const ids of chunks(sessionIds)) {
    // Approvals keep the tool's arguments; deleting the conversation only
    // unlinks them, so they go first.
    const approvals = await admin
      .from("pending_approvals")
      .delete({ count: "exact" })
      .eq("tenant_id", tenantId)
      .in("session_id", ids);
    if (approvals.error) throw new Error(`could not delete approvals: ${approvals.error.message}`);
    counts.pending_approvals += approvals.count ?? 0;
    const sessions = await admin
      .from("chat_sessions")
      .delete({ count: "exact" })
      .eq("tenant_id", tenantId)
      .in("id", ids);
    if (sessions.error) throw new Error(`could not delete conversations: ${sessions.error.message}`);
    counts.chat_sessions += sessions.count ?? 0;
  }
  return counts;
}

async function deleteRunRows(tenantId: string, runIds: readonly string[]): Promise<number> {
  let deleted = 0;
  for (const ids of chunks(runIds)) {
    const { count, error } = await supabaseAdmin()
      .from("background_agent_runs")
      .delete({ count: "exact" })
      .eq("tenant_id", tenantId)
      .in("runtime_run_id", ids);
    if (error) throw new Error(`could not delete runs: ${error.message}`);
    deleted += count ?? 0;
  }
  return deleted;
}

async function countConversationRows(tenantId: string, threadIds: readonly string[] | undefined): Promise<number> {
  let sessions = 0;
  for (const ids of chunks(conversationRowIds(threadIds))) {
    const { count, error } = await supabaseAdmin()
      .from("chat_sessions")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", tenantId)
      .in("id", ids);
    if (error) throw new Error(`could not check conversations: ${error.message}`);
    sessions += count ?? 0;
  }
  return sessions;
}

/** A tool id prefix as a LIKE pattern (`_` is a wildcard there). */
function likePrefix(prefix: string): string {
  return `${prefix.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

const centralRowsStep: StepHandler = async (job) => {
  const tenantId = tenantOf(job);
  if (!tenantId) return { status: "skipped", result: { reason: "the agent computer is gone" } };
  const { target } = job;
  const result: Record<string, unknown> = {};

  if (job.scope === "agent") {
    const inUse = await slugInUse(job);
    if (inUse) {
      // The row with this slug is a living agent's, whatever its id, and so
      // is everything keyed by the slug. What is still the deleted agent's
      // is what was recorded for it: if the new agent wears the old row, the
      // old conversations and runs hang off that row and no cascade took them.
      result.reason = "an agent has this slug; only what was recorded for the deleted one";
      result.conversations = await deleteConversationRows(tenantId, conversationRowIds(target.threadIds));
      result.runs = await deleteRunRows(tenantId, target.runIds ?? []);
      return { status: "done", result, target: marked(job, inUse) };
    }
    if (target.agentId) result.agent = await deleteAgentCentralRows({ tenantId, agentId: target.agentId });
    if (target.agentSlug) {
      result.slugRows = await deleteSlugRows(tenantId, target.agentSlug);
      if (target.includeShared) result.shared = await deleteSharedRows(tenantId, target.agentSlug);
    }
    return { status: "done", result };
  }

  if (job.scope === "connection") {
    // An approval request keeps the tool's arguments verbatim.
    const { data: agent, error } = await supabaseAdmin()
      .from("agents")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("slug", target.agentSlug ?? "")
      .maybeSingle();
    if (error) throw new Error(`agent lookup failed: ${error.message}`);
    let approvals = 0;
    if (agent) {
      if (target.lane === "tiktok") {
        let forms = supabaseAdmin().from("tiktok_post_forms").delete().eq("tenant_id", tenantId).eq("agent_id", agent.id);
        if (target.before) forms = forms.lt("created_at", target.before);
        const { error: formError } = await forms;
        if (formError) throw new Error(`could not delete TikTok forms: ${formError.message}`);
        if (target.agentSlug) {
          for (const item of await tiktokTransfers(tenantId, target.agentSlug, target.before)) await deleteObject(item.key);
        }
      }
      for (const prefix of target.toolPrefixes ?? []) {
        let query = supabaseAdmin()
          .from("pending_approvals")
          .delete({ count: "exact" })
          .eq("tenant_id", tenantId)
          .eq("agent_id", agent.id)
          .like("resource", likePrefix(prefix));
        // With a cutoff, only requests older than it.
        if (target.before) query = query.lt("requested_at", target.before);
        const { count, error: approvalError } = await query;
        if (approvalError) throw new Error(`could not delete approvals: ${approvalError.message}`);
        approvals += count ?? 0;
      }
    }
    return { status: "done", result: { pending_approvals: approvals } };
  }

  // threads, user: the conversations themselves. Only the ids that can be
  // rows here; the agent computer also found conversations that never were.
  result.conversations = await deleteConversationRows(tenantId, conversationRowIds(target.threadIds));
  return { status: "done", result };
};

// ── cloud_files ──────────────────────────────────────────────────────────

/** Connection cleanup keeps uploads made after an account switch. These are
 * temporary copies of the member's videos, separate from the workspace file. */
async function tiktokTransfers(tenant: string, agent: string, before?: string | null) {
  const objects = await listAllStorageObjects(`relay/${tenant}/${agent}/tiktok/`, listObjects);
  return before ? objects.filter(item => item.lastModified.getTime() < Date.parse(before)) : objects;
}

async function purgePrefixes(prefixes: string[]): Promise<Record<string, unknown>> {
  const outcome = await purgeStoragePrefixes(prefixes, { list: listObjects, remove: deleteObject });
  if (outcome.failed > 0 || outcome.unlisted.length > 0) {
    throw new StepFailure(
      `cloud storage: ${outcome.failed} objects could not be deleted, ${outcome.unlisted.length} prefixes could not be listed`,
      { result: { ...outcome } },
    );
  }
  return { ...outcome };
}

/**
 * The storage prefixes of a deleted agent computer that are still safe to
 * empty. Its archives are filed under its slug, and a slug is free to be
 * taken again once the computer is gone: if a computer has that address now,
 * those prefixes are its data, and only the ones under the old tenant id are
 * still ours to delete. If the old computer's row is somehow still there,
 * nothing is.
 */
async function tenantStoragePrefixes(job: DeletionJob): Promise<string[]> {
  const tenantId = job.target.tenantId;
  const prefixes = job.target.storagePrefixes ?? [];
  if (!tenantId || prefixes.length === 0) return [];
  const admin = supabaseAdmin();
  const alive = await admin.from("tenants").select("id").eq("id", tenantId).maybeSingle();
  if (alive.error) throw new Error(`agent computer lookup failed: ${alive.error.message}`);
  if (alive.data) throw new Error("the agent computer still exists; its storage is not owed empty");
  const slug = job.target.tenantSlug ?? job.tenantSlug;
  if (!slug) return prefixes;
  const reused = await admin.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (reused.error) throw new Error(`agent computer lookup failed: ${reused.error.message}`);
  return reused.data ? prefixes.filter((prefix) => prefix.includes(tenantId)) : prefixes;
}

const cloudFilesStep: StepHandler = async (job) => {
  if (job.scope === "tenant") {
    const prefixes = await tenantStoragePrefixes(job);
    if (prefixes.length === 0) return { status: "skipped", result: { reason: "no prefixes to empty" } };
    return { status: "done", result: { prefixes: prefixes.length, ...(await purgePrefixes(prefixes)) } };
  }
  const tenantId = tenantOf(job);
  const slug = job.target.agentSlug;
  if (!tenantId || !slug) return { status: "skipped", result: { reason: "no agent" } };
  const inUse = await slugInUse(job);
  if (inUse) return { status: "skipped", result: { reason: "an agent has this slug" }, target: marked(job, inUse) };
  // Files in transit between the agent computer and the app, keyed by agent.
  return { status: "done", result: await purgePrefixes([`relay/${tenantId}/${slug}/`]) };
};

// ── archives: the day files in cloud storage ─────────────────────────────

type ArchiveState = {
  activityAfter?: string | null;
  activityDone?: boolean;
  logsAfter?: string | null;
  logsDone?: boolean;
  /** `activity:<day>` / `logs:<day>` → why it could not be rewritten. */
  failed?: Record<string, string>;
  daysRewritten?: number;
  /** Traces dropped from the last activity day, for the tail of a run that crossed midnight. */
  carry?: string[];
  /** What a failed activity day was handed, so its retry is handed the same. */
  failedCarry?: Record<string, string[]>;
};

type ActivityFileResult = { domain: string; rowsAfter: number; bytes: number; changed: boolean; empty: boolean };

async function rewriteActivityDay(
  tenantId: string,
  day: string,
  selector: RuntimeSelector,
  carry: readonly string[],
): Promise<{ changed: boolean; carry: string[] }> {
  const admin = supabaseAdmin();
  const { data: rows, error } = await admin
    .from("observability_archive_partitions")
    .select("id, domain, r2_key")
    .eq("tenant_id", tenantId)
    .eq("day", day);
  if (error) throw new Error(error.message);
  if (!rows?.length) return { changed: false, carry: [] };
  const files = await Promise.all(
    rows.map(async (row) => ({
      domain: row.domain,
      getUrl: await presignGet(row.r2_key, { expiresIn: 900 }),
      putUrl: await presignPut(row.r2_key, { expiresIn: 900, contentType: "application/octet-stream" }),
    })),
  );
  const body = await tenantRuntimeApi<{ files?: ActivityFileResult[]; traceIds?: string[] }>(
    tenantId,
    "/admin/data-deletion/archive/activity",
    {
      method: "POST",
      body: JSON.stringify({ files, selector, traceIds: carry }),
      signal: AbortSignal.timeout(RUNTIME_TIMEOUT_MS),
    },
  );
  let changed = false;
  for (const file of body.files ?? []) {
    const row = rows.find((candidate) => candidate.domain === file.domain);
    if (!row || !file.changed) continue;
    changed = true;
    if (file.empty) {
      await deleteObject(row.r2_key);
      const gone = await admin.from("observability_archive_partitions").delete().eq("id", row.id);
      if (gone.error) throw new Error(gone.error.message);
    } else {
      const updated = await admin
        .from("observability_archive_partitions")
        .update({ rows: file.rowsAfter, bytes: file.bytes })
        .eq("id", row.id);
      if (updated.error) throw new Error(updated.error.message);
    }
  }
  return { changed, carry: (body.traceIds ?? []).slice(0, MAX_CARRIED_TRACES) };
}

type RunLogResult = { filesAfter: number; rawBytes: number; archiveBytes: number; changed: boolean; empty: boolean };

async function rewriteRunLogDay(
  tenantId: string,
  row: { id: string; r2_key: string },
  selector: RuntimeSelector,
): Promise<boolean> {
  const admin = supabaseAdmin();
  const body = await tenantRuntimeApi<RunLogResult>(tenantId, "/admin/data-deletion/archive/run-logs", {
    method: "POST",
    body: JSON.stringify({
      getUrl: await presignGet(row.r2_key, { expiresIn: 900 }),
      putUrl: await presignPut(row.r2_key, { expiresIn: 900, contentType: "application/gzip" }),
      // The runs are the scope; tool prefixes only narrow it.
      runIds: selector.runIds ?? [],
      toolPrefixes: selector.toolPrefixes ?? [],
    }),
    signal: AbortSignal.timeout(RUNTIME_TIMEOUT_MS),
  });
  if (!body.changed) return false;
  if (body.empty) {
    await deleteObject(row.r2_key);
    const gone = await admin.from("background_run_log_archives").delete().eq("id", row.id);
    if (gone.error) throw new Error(gone.error.message);
  } else {
    const updated = await admin
      .from("background_run_log_archives")
      .update({ bytes: body.archiveBytes, raw_bytes: body.rawBytes, files: body.filesAfter })
      .eq("id", row.id);
    if (updated.error) throw new Error(updated.error.message);
  }
  return true;
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 300);
}

/**
 * Walk the archive manifests oldest day first, one day per round, and
 * rewrite each day's files without the scope. A day that fails is noted and
 * skipped so it cannot hold up the days behind it; the step only finishes
 * when every day, the failed ones included, has been rewritten.
 *
 * One deletion at a time rewrites an agent computer's archives: two would
 * each download a day, filter it and upload, and the second upload would put
 * back what the first removed.
 */
const archivesStep: StepHandler = async (job, previous) => {
  const tenantId = tenantOf(job);
  if (!tenantId) return { status: "skipped", result: { reason: "the agent computer is gone" } };
  const inUse = await slugInUse(job);
  const target = marked(job, inUse);
  const selector = runtimeSelector(job.scope, { ...job.target, ...(target ?? {}) }, {
    bySlug: job.scope === "connection" || (job.scope === "agent" && !inUse),
  });
  if (!selector) return { status: "skipped", result: { reason: "nothing recorded to delete" }, target };

  const state: ArchiveState = { ...(previous?.result as ArchiveState | undefined) };
  state.failed = { ...(state.failed ?? {}) };
  state.daysRewritten ??= 0;
  // Run logs are rewritten by run id. With none recorded there is no scope.
  if (!selector.runIds?.length) state.logsDone = true;

  // With a cutoff, only the days that lie wholly before it.
  const lastDay = archiveDayBefore(job.target.before);

  if (await anotherJobRunning(tenantId, job.id)) {
    throw new StepFailure("another deletion on this agent computer is running; the archives wait their turn", {
      result: state,
      target,
    });
  }
  const admin = supabaseAdmin();

  const attempt = async (key: string, run: () => Promise<boolean>) => {
    try {
      if (await run()) state.daysRewritten = (state.daysRewritten ?? 0) + 1;
      delete state.failed?.[key];
    } catch (error) {
      (state.failed as Record<string, string>)[key] = errorText(error);
    }
  };
  state.failedCarry = { ...(state.failedCarry ?? {}) };
  // One day of the forward walk. If it fails, `state.carry` is left as it
  // was (the next day is still handed it) and kept with the failed day.
  const activityDay = (day: string) => async () => {
    const carryIn = state.carry ?? [];
    (state.failedCarry as Record<string, string[]>)[`activity:${day}`] = carryIn;
    const outcome = await rewriteActivityDay(tenantId, day, selector, carryIn);
    delete state.failedCarry?.[`activity:${day}`];
    state.carry = outcome.carry;
    return outcome.changed;
  };
  // A failed day, again: with what it was handed then, and then the days
  // after it with what it hands on, for as long as there is something to hand.
  const retryActivityDay = (day: string) => async () => {
    let outcome = await rewriteActivityDay(tenantId, day, selector, state.failedCarry?.[`activity:${day}`] ?? []);
    delete state.failedCarry?.[`activity:${day}`];
    const changed = outcome.changed;
    let after = day;
    for (let hops = 0; hops < 7 && outcome.carry.length > 0; hops += 1) {
      let query = admin
        .from("observability_archive_partitions")
        .select("day")
        .eq("tenant_id", tenantId)
        .gt("day", after)
        .order("day", { ascending: true })
        .limit(1);
      if (lastDay) query = query.lt("day", lastDay);
      const { data, error } = await query;
      if (error) throw new Error(error.message);
      const next = data?.[0]?.day;
      if (!next) break;
      outcome = await rewriteActivityDay(tenantId, next, selector, outcome.carry);
      after = next;
    }
    return changed;
  };

  if (!state.activityDone) {
    let query = admin
      .from("observability_archive_partitions")
      .select("day")
      .eq("tenant_id", tenantId)
      .order("day", { ascending: true })
      .limit(1);
    if (state.activityAfter) query = query.gt("day", state.activityAfter);
    if (lastDay) query = query.lt("day", lastDay);
    const { data, error } = await query;
    if (error) throw new StepFailure(`archive manifest: ${error.message}`, { result: state, target });
    const day = data?.[0]?.day;
    if (day) {
      await attempt(`activity:${day}`, activityDay(day));
      state.activityAfter = day;
    } else {
      state.activityDone = true;
      state.carry = [];
    }
    return { status: "pending", result: state, target };
  }

  if (!state.logsDone) {
    let query = admin
      .from("background_run_log_archives")
      .select("id, day, r2_key")
      .eq("tenant_id", tenantId)
      .order("day", { ascending: true })
      .limit(1);
    if (state.logsAfter) query = query.gt("day", state.logsAfter);
    if (lastDay) query = query.lt("day", lastDay);
    const { data, error } = await query;
    if (error) throw new StepFailure(`run-log manifest: ${error.message}`, { result: state, target });
    const row = data?.[0];
    if (row) {
      await attempt(`logs:${row.day}`, () => rewriteRunLogDay(tenantId, row, selector));
      state.logsAfter = row.day;
    } else {
      state.logsDone = true;
    }
    return { status: "pending", result: state, target };
  }

  // Both walks are over. Anything that failed along the way gets another go.
  for (const key of Object.keys(state.failed)) {
    const [kind, day] = key.split(":") as [string, string];
    if (kind === "activity") {
      await attempt(key, retryActivityDay(day));
      continue;
    }
    const { data: row, error } = await admin
      .from("background_run_log_archives")
      .select("id, r2_key")
      .eq("tenant_id", tenantId)
      .eq("day", day)
      .maybeSingle();
    // A lookup that failed is not "the day is gone": keep it on the list.
    if (error) state.failed[key] = errorText(error);
    else if (row) await attempt(key, () => rewriteRunLogDay(tenantId, row, selector));
    else delete state.failed[key];
  }
  const stillFailed = Object.keys(state.failed);
  if (stillFailed.length > 0) {
    throw new StepFailure(`${stillFailed.length} archive days could not be rewritten: ${stillFailed.slice(0, 5).join(", ")}`, {
      result: state,
      target,
    });
  }
  return { status: "done", result: state, target };
};

// ── verify: look again, and say what is left ─────────────────────────────

async function countRows(table: (typeof AGENT_SLUG_TABLES)[number], tenantId: string, slug: string): Promise<number> {
  const { count, error } = await supabaseAdmin()
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq("agent_slug", slug);
  if (error) throw new Error(`could not count ${table}: ${error.message}`);
  return count ?? 0;
}

const verifyStep: StepHandler = async (job): Promise<StepOutcome> => {
  const tenantId = tenantOf(job);
  const leftovers: Record<string, Record<string, number>> = {};
  const redo = new Set<DeletionStep>();
  const note = (group: string, step: DeletionStep, counts: Record<string, number>) => {
    if (Object.keys(counts).length === 0) return;
    leftovers[group] = counts;
    redo.add(step);
  };
  let target: DeletionTarget | undefined;

  if (job.scope === "tenant") {
    const storage: Record<string, number> = {};
    for (const prefix of await tenantStoragePrefixes(job)) {
      const objects = await listAllStorageObjects(prefix, listObjects);
      if (objects.length > 0) storage[prefix] = objects.length;
    }
    note("cloud_files", "cloud_files", storage);
  } else if (tenantId) {
    const inUse = await slugInUse(job);
    target = marked(job, inUse);
    const bySlug = job.scope === "connection" || (job.scope === "agent" && !inUse);
    const selector = runtimeSelector(job.scope, job.target, { bySlug });
    if (selector) {
      const report = await callRuntime(tenantId, "plan", selector);
      if (report.errors?.length) throw new Error(report.errors.join("; "));
      // The agent computer saw an agent with the slug: what it listed by
      // slug is that agent's. Check again next time, by ids only.
      if (bySlug && job.scope === "agent" && report.agentExists) {
        return { status: "pending", result: { reason: "an agent has this slug" }, target: { ...job.target, slugInUse: true } };
      }
      note("agent_computer", "runtime", remainingStores({ mode: "plan", stores: report.stores }));
    }

    const central: Record<string, number> = {};
    const admin = supabaseAdmin();
    if (job.scope === "connection" && job.target.lane === "tiktok" && job.target.agentSlug) {
      const { data: agent, error } = await admin.from("agents").select("id").eq("tenant_id", tenantId).eq("slug", job.target.agentSlug).maybeSingle();
      if (error) throw new Error(`could not check TikTok agent: ${error.message}`);
      if (agent) {
        let forms = admin.from("tiktok_post_forms").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("agent_id", agent.id);
        if (job.target.before) forms = forms.lt("created_at", job.target.before);
        const { count, error: formError } = await forms;
        if (formError) throw new Error(`could not check TikTok forms: ${formError.message}`);
        if (count) central.tiktok_post_forms = count;
        const transfers = await tiktokTransfers(tenantId, job.target.agentSlug, job.target.before);
        if (transfers.length) central.tiktok_transfers = transfers.length;
      }
    }
    if (job.scope === "agent" && !inUse) {
      if (job.target.agentId) {
        const { count, error } = await admin
          .from("agents")
          .select("id", { count: "exact", head: true })
          .eq("id", job.target.agentId);
        if (error) throw new Error(`could not check the agent row: ${error.message}`);
        if (count) central.agents = count;
      }
      if (job.target.agentSlug) {
        for (const table of AGENT_SLUG_TABLES) {
          const left = await countRows(table, tenantId, job.target.agentSlug);
          if (left > 0) central[table] = left;
        }
      }
    } else if (job.scope === "threads" || job.scope === "user" || job.scope === "agent") {
      // (an agent whose slug is in use: its recorded conversations, by id)
      const sessions = await countConversationRows(tenantId, job.target.threadIds);
      if (sessions > 0) central.chat_sessions = sessions;
    }
    note("database", "central_rows", central);
  }

  const result = { checkedAt: new Date().toISOString(), leftovers };
  if (redo.size > 0) return { status: "pending", result, redo: [...redo], target };
  return { status: "done", result, target };
};

export const DELETION_HANDLERS: Record<DeletionStep, StepHandler> = {
  runtime: runtimeStep,
  runtime_secrets: runtimeSecretsStep,
  central_rows: centralRowsStep,
  cloud_files: cloudFilesStep,
  archives: archivesStep,
  verify: verifyStep,
};
