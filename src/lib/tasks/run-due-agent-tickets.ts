import { serverEnv } from "@/env";
import { randomUUID } from "node:crypto";
import { after } from "next/server";
import {
  composeUpstreamContent,
  loadAttachments,
  type UpstreamUserContent,
  type VerifiedAttachment,
} from "@/lib/chat/attachments";
import { MAX_UPLOAD_FILES_PER_BATCH } from "@/lib/drive/limits";
import { ensureMastraMemoryThread } from "@/lib/mastra/open-agent-stream";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { DEFAULT_LOCALE, normalizeLocale, type Locale } from "@/lib/i18n/locales";
import { translate } from "@/lib/i18n/translate";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";
import { planRunRetry } from "@/lib/tasks/background-run-reconcile";
import { nextCronOccurrence } from "@/lib/tasks/cron";
import { keepRuntimeWarm } from "@/lib/tasks/keep-runtime-warm";
import { RUNNABLE_TASK_STATUSES } from "@/lib/tasks/status";


/**
 * Watchdog freshness window: a tenant whose runtime task dispatcher stamped
 * `workspace_runtimes.task_dispatcher_at` within this window is considered
 * dispatcher-covered — the global (Vercel-cron) sweep leaves its tickets to
 * the runtime tick. The dispatcher ticks every minute, so 3 missed ticks
 * means it is asleep/down and the watchdog takes over. Ticket locking stays
 * atomic either way, so an overlap can never double-fire a ticket.
 */
const DISPATCHER_FRESH_MS = 3 * 60_000;

async function dispatcherCoveredTenants(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantIds: string[],
): Promise<Set<string>> {
  if (tenantIds.length === 0) return new Set();
  const cutoff = new Date(Date.now() - DISPATCHER_FRESH_MS).toISOString();
  const { data } = await admin
    .from("workspace_runtimes")
    .select("tenant_id")
    .in("tenant_id", Array.from(new Set(tenantIds)))
    .gte("task_dispatcher_at", cutoff);
  return new Set((data ?? []).map((row) => row.tenant_id));
}

export type TicketRunOutcome = {
  ticketId: string;
  ok: boolean;
  runId?: string;
  sessionId?: string;
  error?: string;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Drive-watch batch coalescing window. New files only fire a run once the
 * folder has been quiet for this long, so a burst of uploads that straddles a
 * sweep boundary is processed as a single batch (one agent run / one output)
 * instead of being split across two runs. Bypassed once a ticket already has
 * a full batch (`MAX_UPLOAD_FILES_PER_BATCH`) waiting. Override with
 * `DRIVE_WATCH_SETTLE_SECONDS`.
 */
const DRIVE_WATCH_SETTLE_MS = (() => {
  const raw = Number.parseInt(process.env.DRIVE_WATCH_SETTLE_SECONDS ?? "", 10);
  return Number.isFinite(raw) && raw >= 0 ? raw * 1000 : 30_000;
})();

/**
 * Find and run schedule-triggered task tickets whose `start_at` has elapsed.
 *
 * The board status gates automated dispatch: only tickets in a runnable status
 * (`RUNNABLE_TASK_STATUSES`) fire. Moving a ticket to `backlog` pauses its
 * schedule; `done` stops it. Manual "run now" (`runTaskTicketNow`) deliberately
 * ignores the gate — an explicit click outranks the column.
 *
 * @param input.limit Max tickets to process this call (clamped to 15).
 * @param input.tenantId If provided, restrict to tickets owned by this tenant.
 *   Used by the per-computer Mastra `taskDispatcher` workflow so each computer
 *   only dispatches its own tenant's tickets. When omitted the helper does a
 *   global scan (legacy pg_cron path).
 */
export async function runDueAgentTickets(input: {
  limit?: number;
  tenantId?: string;
  /** Watchdog mode (global sweep): skip tenants with a fresh runtime-dispatcher heartbeat. */
  excludeDispatcherCovered?: boolean;
}): Promise<{
  results: TicketRunOutcome[];
}> {
  const limit = typeof input.limit === "number" && input.limit > 0 ? Math.min(input.limit, 15) : 8;
  const admin = supabaseAdmin();
  const nowIso = new Date().toISOString();

  let query = admin
    .from("task_tickets")
    .select(
      "id, tenant_id, title, description, assignee_agent_id, created_by, linked_session_id, cron",
    )
    .eq("assignee_type", "agent")
    .eq("run_status", "pending")
    .eq("trigger_kind", "schedule")
    .in("status", RUNNABLE_TASK_STATUSES)
    .not("assignee_agent_id", "is", null)
    .not("start_at", "is", null)
    .lte("start_at", nowIso)
    .order("start_at", { ascending: true })
    .limit(limit);
  if (input.tenantId) query = query.eq("tenant_id", input.tenantId);
  const { data: candidates, error: listErr } = await query;

  if (listErr) throw new Error(listErr.message);
  const covered = input.excludeDispatcherCovered
    ? await dispatcherCoveredTenants(admin, (candidates ?? []).map((row) => row.tenant_id))
    : new Set<string>();
  const results: TicketRunOutcome[] = [];

  for (const row of candidates ?? []) {
    if (covered.has(row.tenant_id)) continue;
    const assigneeAgentId = row.assignee_agent_id;
    if (!assigneeAgentId) continue;

    const lock = await tryLockTicket(admin, row.id, nowIso);
    if (!lock) {
      continue;
    }

    try {
      const enqueued = await enqueueLockedTicket(admin, {
        ...row,
        assignee_agent_id: assigneeAgentId,
      }, {
        triggerKind: "schedule",
      });
      results.push({
        ticketId: row.id,
        ok: true,
        runId: enqueued.controlRunId,
        sessionId: enqueued.sessionId,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : typeof err === "string" ? err : JSON.stringify(err);
      await markScheduleEnqueueFailed(admin, row.id, row.cron, message, row.tenant_id);
      await appendTaskComment(admin, row.tenant_id, row.id, {
        agentId: assigneeAgentId,
        body: `Agent run failed to queue: ${message.slice(0, 500)}`,
      });
      results.push({ ticketId: row.id, ok: false, error: message.slice(0, 300) });
    }
  }

  return { results };
}

function scheduleNextRun(cron: string | null, after: Date): string | null {
  if (!cron) return null;
  return nextCronOccurrence(cron, after);
}

type DriveWatchOutcome = {
  ticketId: string;
  ok: boolean;
  files: number;
  runId?: string;
  error?: string;
};

/**
 * Drive-watch trigger runner.
 *
 * Polls task_tickets where trigger_kind='drive_watch' and run_status='pending',
 * collects files inside the watched folder that became `ready` after
 * `watch_last_seen_at`, and fires the agent once with the batch.
 *
 * Resolution:
 *   - files where parent_id = watch_folder_id, status = 'ready',
 *     ready_at > watch_last_seen_at
 *
 * After each run (success *or* failure) the high-water mark is bumped
 * (on reconcile) to the newest file's `ready_at` so subsequent polls don't
 * replay the same batch indefinitely.
 */
export async function runDueDriveWatchTickets(input: {
  limit?: number;
  tenantId?: string;
  /** Watchdog mode (global sweep): skip tenants with a fresh runtime-dispatcher heartbeat. */
  excludeDispatcherCovered?: boolean;
}): Promise<{
  results: DriveWatchOutcome[];
}> {
  const limit = typeof input.limit === "number" && input.limit > 0 ? Math.min(input.limit, 15) : 8;
  const admin = supabaseAdmin();

  let query = admin
    .from("task_tickets")
    .select(
      "id, tenant_id, title, description, assignee_agent_id, created_by, linked_session_id, watch_folder_id, watch_last_seen_at",
    )
    .eq("trigger_kind", "drive_watch")
    .eq("run_status", "pending")
    .in("status", RUNNABLE_TASK_STATUSES)
    .not("assignee_agent_id", "is", null)
    .not("watch_folder_id", "is", null)
    .not("watch_last_seen_at", "is", null)
    .order("watch_last_seen_at", { ascending: true })
    .limit(limit);
  if (input.tenantId) query = query.eq("tenant_id", input.tenantId);
  const { data: candidates, error: listErr } = await query;
  if (listErr) throw new Error(listErr.message);
  const covered = input.excludeDispatcherCovered
    ? await dispatcherCoveredTenants(admin, (candidates ?? []).map((row) => row.tenant_id))
    : new Set<string>();

  const results: DriveWatchOutcome[] = [];
  for (const row of candidates ?? []) {
    if (covered.has(row.tenant_id)) continue;
    const assigneeAgentId = row.assignee_agent_id;
    const folderId = row.watch_folder_id;
    if (!assigneeAgentId || !folderId) continue;

    const since = row.watch_last_seen_at ?? new Date(0).toISOString();
    // `ready_at` (when the file finished uploading), not `created_at` (when the
    // upload row was reserved), is the watermark — see the ready_at migration.
    const query = admin
      .from("drive_objects")
      .select("id, filename, parent_id, mime_type, size_bytes, created_at, ready_at")
      .eq("tenant_id", row.tenant_id)
      .eq("parent_id", folderId)
      .eq("kind", "file")
      .eq("status", "ready")
      .is("trashed_at", null)
      .gt("ready_at", since)
      .order("ready_at", { ascending: true })
      .limit(MAX_UPLOAD_FILES_PER_BATCH);
    const { data: files, error: filesErr } = await query;
    if (filesErr) {
      console.error("[tasks] drive watch file scan failed", { ticketId: row.id, error: filesErr });
      continue;
    }
    if (!files || files.length === 0) continue;

    const newestRow = files[files.length - 1];
    const newest = newestRow.ready_at ?? newestRow.created_at;
    // Coalesce bursts: hold off until the folder has been quiet for the settle
    // window so files uploaded together fire one batched run. Skip the wait
    // once the batch cap is reached — there's no point accumulating further.
    if (
      files.length < MAX_UPLOAD_FILES_PER_BATCH &&
      Date.now() - Date.parse(newest) < DRIVE_WATCH_SETTLE_MS
    ) {
      continue;
    }

    const lock = await tryLockDriveWatchTicket(admin, row.id, since);
    if (!lock) continue;
    const fileBatch = files as {
      id: string;
      filename: string;
      parent_id: string | null;
      mime_type: string | null;
      size_bytes: number | null;
      created_at: string;
      ready_at: string | null;
    }[];
    try {
      const enqueued = await enqueueLockedTicket(
        admin,
        { ...row, assignee_agent_id: assigneeAgentId },
        {
          triggerKind: "drive_watch",
          startComment: `Drive watch fired with ${fileBatch.length} new file${fileBatch.length === 1 ? "" : "s"}.`,
          driveWatchNewestAt: newest,
          driveWatchFileCount: fileBatch.length,
          driveWatchFileIds: fileBatch.map((file) => file.id),
        },
      );
      results.push({
        ticketId: row.id,
        ok: true,
        files: fileBatch.length,
        runId: enqueued.controlRunId,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : typeof err === "string" ? err : JSON.stringify(err);
      await admin
        .from("task_tickets")
        .update({
          run_status: "pending",
          last_run_at: new Date().toISOString(),
          last_run_error: message.slice(0, 800),
        })
        .eq("id", row.id);
      await appendTaskComment(admin, row.tenant_id, row.id, {
        agentId: assigneeAgentId,
        body: `Drive watch run failed to queue: ${message.slice(0, 500)}`,
      });
      results.push({ ticketId: row.id, ok: false, files: fileBatch.length, error: message.slice(0, 300) });
    }
  }

  return { results };
}

/**
 * Low-latency drive-watch nudge, invoked from the upload-finalize path.
 *
 * When a file lands in a folder that a `drive_watch` ticket is watching, we
 * wait one settle window — so a burst of uploads still coalesces into a single
 * batched run — and then ask the cron endpoint (which owns the long
 * `maxDuration` + keep-warm budget) to dispatch immediately, instead of
 * waiting for the next periodic Vercel Cron tick.
 *
 * Best-effort: no-ops cheaply when the folder isn't watched, and the periodic
 * cron remains the backstop if this nudge is dropped (e.g. instance recycled).
 * Goes to the app's configured address (`APP_URL`) when there is one, and to
 * the caller's own origin otherwise. The request carries the platform-wide
 * secret, so it must not follow an origin read from a request wherever one is
 * configured: a deployment that answers for a host it does not own would send
 * the secret there.
 */
export function scheduleDriveWatchNudge(input: {
  tenantId: string;
  folderId: string | null;
  origin: string;
}): void {
  const { tenantId, folderId, origin } = input;
  if (!folderId || !origin) return;

  const run = async () => {
    const admin = supabaseAdmin();
    const { data: watcher } = await admin
      .from("task_tickets")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("trigger_kind", "drive_watch")
      .eq("run_status", "pending")
      .in("status", RUNNABLE_TASK_STATUSES)
      .eq("watch_folder_id", folderId)
      .limit(1)
      .maybeSingle();
    if (!watcher) return;

    // Let the folder settle so files uploaded together batch into one run.
    await new Promise((resolve) => setTimeout(resolve, DRIVE_WATCH_SETTLE_MS + 1_000));

    const env = serverEnv();
    try {
      const base = (env.appUrl ?? origin).replace(/\/+$/, "");
      await fetch(`${base}/api/internal/cron/tasks-run-due`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${env.runtimeGatewaySecret}`,
          "X-Mastra-Auth": env.runtimeGatewaySecret,
        },
        body: JSON.stringify({ tenant_id: tenantId }),
        cache: "no-store",
      });
    } catch (error) {
      console.warn(
        "[drive-watch-nudge] dispatch failed",
        tenantId,
        error instanceof Error ? error.message : error,
      );
    }
  };

  // Run after the response is sent; fall back to a detached promise when
  // there's no request context (tests/scripts).
  try {
    after(run);
  } catch {
    void run();
  }
}

async function tryLockDriveWatchTicket(
  admin: ReturnType<typeof supabaseAdmin>,
  ticketId: string,
  knownLastSeenAt: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from("task_tickets")
    .update({ run_status: "running", last_run_at: new Date().toISOString() })
    .eq("id", ticketId)
    .eq("run_status", "pending")
    .in("status", RUNNABLE_TASK_STATUSES)
    .eq("watch_last_seen_at", knownLastSeenAt)
    .select("id")
    .maybeSingle();
  if (error || !data) return false;
  return true;
}

export async function runTaskTicketNow(input: {
  tenantId: string;
  ticketId: string;
  userId: string;
}): Promise<TicketRunOutcome> {
  const admin = supabaseAdmin();
  const nowIso = new Date().toISOString();
  const { data: row, error } = await admin
    .from("task_tickets")
    .select(
      "id, tenant_id, title, description, assignee_agent_id, created_by, linked_session_id, cron",
    )
    .eq("tenant_id", input.tenantId)
    .eq("id", input.ticketId)
    .eq("assignee_type", "agent")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) return { ticketId: input.ticketId, ok: false, error: "ticket not found" };
  const assigneeAgentId = row.assignee_agent_id;
  if (!assigneeAgentId) {
    return { ticketId: input.ticketId, ok: false, error: "ticket is not assigned to an agent" };
  }

  const { data: locked, error: lockError } = await admin
    .from("task_tickets")
    .update({
      run_status: "running",
      last_run_at: nowIso,
      last_run_error: null,
    })
    .eq("tenant_id", input.tenantId)
    .eq("id", input.ticketId)
    .neq("run_status", "running")
    .select("id")
    .maybeSingle();
  if (lockError) throw new Error(lockError.message);
  if (!locked) return { ticketId: input.ticketId, ok: false, error: "ticket already running" };

  try {
    const enqueued = await enqueueLockedTicket(admin, {
      ...row,
      assignee_agent_id: assigneeAgentId,
    }, {
      triggerKind: "manual",
      requestedBy: input.userId,
      startComment: "Manual agent run queued.",
    });
    return {
      ticketId: input.ticketId,
      ok: true,
      runId: enqueued.controlRunId,
      sessionId: enqueued.sessionId,
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : typeof err === "string" ? err : JSON.stringify(err);
    await markScheduleEnqueueFailed(admin, input.ticketId, row.cron, message, input.tenantId);
    await appendTaskComment(admin, input.tenantId, input.ticketId, {
      agentId: assigneeAgentId,
      authorId: input.userId,
      body: `Manual agent run failed to queue: ${message.slice(0, 500)}`,
    });
    return { ticketId: input.ticketId, ok: false, error: message.slice(0, 300) };
  }
}

async function tryLockTicket(
  admin: ReturnType<typeof supabaseAdmin>,
  ticketId: string,
  nowIso: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from("task_tickets")
    .update({
      run_status: "running",
      last_run_at: nowIso,
    })
    .eq("id", ticketId)
    .eq("run_status", "pending")
    .in("status", RUNNABLE_TASK_STATUSES)
    .lte("start_at", nowIso)
    .select("id")
    .maybeSingle();
  if (error || !data) return false;
  return true;
}

type TicketRow = {
  id: string;
  tenant_id: string;
  title: string;
  description: string | null;
  assignee_agent_id: string;
  created_by: string | null;
  linked_session_id: string | null;
  cron?: string | null;
};

type EnqueueOptions = {
  triggerKind: "schedule" | "drive_watch" | "manual";
  requestedBy?: string | null;
  /** Comment recorded when the run kicks off. */
  startComment?: string;
  /** Newest `ready_at` in the batch; becomes the ticket's new high-water mark. */
  driveWatchNewestAt?: string;
  driveWatchFileCount?: number;
  driveWatchFileIds?: string[];
};

type PreparedTicketRun = {
  agentSlug: string;
  sessionId: string;
  memoryUser: string | null;
  memoryEmail: string | null;
  resource: string;
  content: UpstreamUserContent;
  /**
   * The kickoff prompt as plain text (what `content` carries before any
   * attachment composition). Stored on the run row so the thread can show
   * what the agent was asked while Mastra memory is still empty — see
   * `kickoff` in `GET /api/chat/sessions/[id]/messages`.
   */
  promptText: string;
  attachments: VerifiedAttachment[];
};

type EnqueuedTicketRun = {
  controlRunId: string;
  runtimeRunId: string;
  sessionId: string;
};

async function enqueueLockedTicket(
  admin: ReturnType<typeof supabaseAdmin>,
  ticket: TicketRow,
  options: EnqueueOptions,
): Promise<EnqueuedTicketRun> {
  const prepared = await prepareTicketRun(admin, ticket, options);

  const controlRunId = randomUUID();
  const runtimeRunId = randomUUID();
  const ownerUserId = isUuid(prepared.memoryUser) ? prepared.memoryUser : null;
  const now = new Date().toISOString();
  const attachmentContext = prepared.attachments.map((attachment) => ({
    drive_object_id: attachment.id,
    filename: attachment.filename,
    mime_type: attachment.mimeType,
    size_bytes: attachment.sizeBytes,
    // Same split as /api/chat: the staged workspace copy is the original,
    // the model-facing URL may be a downscaled rendition.
    download_url: attachment.originalUrl,
    model_url: attachment.downloadUrl,
    current_turn: true,
  }));
  const metadata = {
    agent_slug: prepared.agentSlug,
    // Mastra writes the turn's user + assistant rows to memory only when the
    // run ends (or suspends), so for the whole of a long ticket run the thread
    // has nothing to show for what was asked. Keeping the kickoff text here
    // lets the transcript render it immediately; it is dropped again as soon
    // as the real message lands in memory.
    kickoff_prompt: prepared.promptText,
    task_ticket: {
      trigger_kind: options.triggerKind,
      cron: ticket.cron ?? null,
      drive_watch_newest_ready_at: options.driveWatchNewestAt,
      drive_watch_file_count: options.driveWatchFileCount,
    },
  } satisfies Json;

  const { error: insertError } = await admin.from("background_agent_runs").insert({
    id: controlRunId,
    tenant_id: ticket.tenant_id,
    agent_id: ticket.assignee_agent_id,
    session_id: prepared.sessionId,
    task_ticket_id: ticket.id,
    runtime_run_id: runtimeRunId,
    trigger_kind: "task_ticket",
    status: "queued",
    created_by: options.requestedBy ?? ticket.created_by,
    owner_user_id: ownerUserId,
    metadata,
  });
  if (insertError) throw new Error(insertError.message);

  const { response } = await tenantRuntimeFetch(ticket.tenant_id, "/admin/background-runs", {
    method: "POST",
    body: JSON.stringify({
      runId: runtimeRunId,
      controlRunId,
      agentSlug: prepared.agentSlug,
      messages: [{ role: "user", content: prepared.content }],
      options: {
        memory: { thread: prepared.sessionId, resource: prepared.resource },
        requestContext: {
          tenant_id: ticket.tenant_id,
          user_id: prepared.memoryUser,
          user_email: prepared.memoryEmail,
          owner_user_id: prepared.memoryUser,
          session_id: prepared.sessionId,
          task_ticket_id: ticket.id,
          background_run_id: controlRunId,
          trigger_kind: "task_ticket",
          attachments: attachmentContext,
        },
        runtimeContext: {
          tenant_id: ticket.tenant_id,
          user_id: prepared.memoryUser,
          user_email: prepared.memoryEmail,
          owner_user_id: prepared.memoryUser,
          session_id: prepared.sessionId,
          task_ticket_id: ticket.id,
          background_run_id: controlRunId,
          trigger_kind: "task_ticket",
          attachments: attachmentContext,
        },
      },
    }),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    await updateBackgroundRunStatus(
      admin,
      controlRunId,
      "failed",
      `runtime returned ${response.status}: ${body.slice(0, 500)}`,
    );
    throw new Error(`Mastra runtime returned ${response.status}: ${body.slice(0, 500)}`);
  }

  await appendTaskComment(admin, ticket.tenant_id, ticket.id, {
    agentId: ticket.assignee_agent_id,
    authorId: options.requestedBy ?? null,
    body: options.startComment ?? "Agent run queued from the scheduled start date.",
  });

  await admin
    .from("task_tickets")
    .update({ linked_session_id: prepared.sessionId })
    .eq("tenant_id", ticket.tenant_id)
    .eq("id", ticket.id);

  // Keep the task row in a running state immediately. The runtime owns the
  // fine-grained queued/running/waiting lifecycle through background_agent_runs.
  await admin
    .from("task_tickets")
    .update({ run_status: "running", last_run_error: null })
    .eq("tenant_id", ticket.tenant_id)
    .eq("id", ticket.id);

  await admin
    .from("background_agent_runs")
    .update({ updated_at: now })
    .eq("id", controlRunId);

  // Headless stream drain: hold an external SSE connection to the runtime for the
  // run's lifetime, mirroring what the chat UI does for foreground runs. This
  // run's lifetime. Runs `after()` the response returns to the caller, bounded
  // by the route's `maxDuration`.
  scheduleKeepRuntimeWarm({
    controlRunId,
    runtimeRunId,
    tenantId: ticket.tenant_id,
    agentId: ticket.assignee_agent_id,
    sessionId: prepared.sessionId,
    userId: ownerUserId,
  });

  return { controlRunId, runtimeRunId, sessionId: prepared.sessionId };
}

function scheduleKeepRuntimeWarm(input: {
  controlRunId: string;
  runtimeRunId: string;
  tenantId: string;
  agentId: string;
  sessionId: string | null;
  userId: string | null;
}): void {
  // `after()` requires a request context. When called from a Next.js route
  // (manual run, cron dispatcher) we're inside one; outside (tests, scripts)
  // it throws — fall back to a detached promise that resolves silently so the
  // enqueue still succeeds.
  try {
    after(async () => {
      try {
        await keepRuntimeWarm(input);
      } catch (error) {
        console.warn(
          "[task-run] keepRuntimeWarm failed",
          input.controlRunId,
          error instanceof Error ? error.message : error,
        );
      }
    });
  } catch (error) {
    if (
      error instanceof Error &&
      /requestAsyncStorage|outside.*request|not in.*request/i.test(error.message)
    ) {
      void keepRuntimeWarm(input).catch((err) =>
        console.warn(
          "[task-run] detached keepRuntimeWarm failed",
          input.controlRunId,
          err instanceof Error ? err.message : err,
        ),
      );
      return;
    }
    throw error;
  }
}

async function prepareTicketRun(
  admin: ReturnType<typeof supabaseAdmin>,
  ticket: TicketRow,
  options: EnqueueOptions,
): Promise<PreparedTicketRun> {
  const [{ data: agent, error: aErr }] = await Promise.all([
    admin.from("agents").select("slug, model").eq("id", ticket.assignee_agent_id).maybeSingle(),
  ]);
  if (aErr || !agent?.slug) throw new Error(aErr?.message ?? "agent not found");

  // Who the run is for: whoever pressed Run, else the task's creator. A task
  // whose creator's account is gone (`created_by` is set null on delete) runs
  // for nobody: it used to run as the agent computer's first member, with that
  // person's own connections (docs/security/connection-fallback.md).
  const memoryUser = options.requestedBy ?? ticket.created_by ?? null;
  // The runtime keys per-user workspace folders on `user_email` first
  // (see apps/mastra-runtime/src/workspace.ts), falling back to `user_id`.
  // Interactive chat passes the email, so headless task runs must too or
  // they spawn a parallel `users/<uuid>/` folder instead of writing into
  // the same `users/<email>/` workspace the user sees from chat.
  const memoryEmail = await resolveUserEmail(admin, memoryUser);
  // Every run gets a FRESH session (and therefore a fresh memory thread).
  // Reusing `linked_session_id` across runs let each run's stored tool
  // results (e.g. a full day's Lark fetch, ~130 KB per run) accumulate in
  // one thread until it exceeded the model's context window — and, before
  // that, ballooned the runtime past its memory cap mid-run. Cross-run
  // continuity lives in resource-scoped working memory, which survives the
  // rotation; `linked_session_id` tracks the latest run's thread so the
  // ticket UI always opens the most recent conversation.
  const nowStamp = new Date().toISOString();
  const title = ticket.title.trim().slice(0, 80);
  const { data: sess, error: sErr } = await admin
    .from("chat_sessions")
    .insert({
      tenant_id: ticket.tenant_id,
      agent_id: ticket.assignee_agent_id,
      user_id: memoryUser,
      title: `${title.length > 0 ? title : "Task ticket"} — ${nowStamp.slice(0, 10)}`,
      last_message_at: nowStamp,
    })
    .select("id")
    .single();
  if (sErr || !sess) throw new Error(sErr?.message ?? "failed to create session");
  // `linked_session_id` is stamped by enqueueLockedTicket only after the
  // runtime accepts the run, so a failed enqueue leaves the ticket linked
  // to the previous (real) conversation instead of an empty orphan.
  const sessionId = sess.id;
  if (options.requestedBy) {
    await ensureSessionVisibleToUser(admin, sessionId, options.requestedBy, ticket.created_by);
  }

  const locale = await resolveUserLocale(admin, options.requestedBy ?? ticket.created_by);
  const fileCount = options.driveWatchFileCount ?? 0;
  const fileLabel = translate(locale, fileCount === 1 ? "file" : "files");
  const triggerSummary =
    options.triggerKind === "manual"
      ? translate(locale, "Manual task run triggered by an agent computer member.")
      : options.triggerKind === "drive_watch"
        ? translate(locale, "Automated ticket run: drive watch fired ({count} new {fileLabel}).", {
            count: fileCount,
            fileLabel,
          })
        : translate(
            locale,
            "Automated ticket run triggered by scheduler (scheduled start reached).",
          );

  const promptLines: string[] = [
    triggerSummary,
    "",
    translate(locale, "Title: {title}", { title: ticket.title }),
    "",
    ticket.description?.trim()
      ? translate(locale, "Description:\n{description}", { description: ticket.description })
      : translate(locale, "No extra description supplied."),
  ];
  if (options.triggerKind === "drive_watch") {
    promptLines.push(
      "",
      translate(locale, "Trigger: {count} new {fileLabel} landed in the watched folder.", {
        count: fileCount,
        fileLabel,
      }),
      translate(
        locale,
        "The watched files are attached to this run. Use the attachment manifest for drive_object_id, filename, MIME type, size, and download URL.",
      ),
    );
  }
  promptLines.push(
    "",
    translate(locale, "Work on this ticket now and finish with a short summary of outcomes."),
  );
  const prompt = promptLines.join("\n");
  const attachments = options.driveWatchFileIds?.length
    ? await loadAttachments(ticket.tenant_id, memoryUser ?? "", options.driveWatchFileIds, {
        signAsOwner: true,
      })
    : [];
  const content = attachments.length > 0
    ? await composeUpstreamContent(prompt, attachments, agent.model)
    : prompt;

  const resource =
    typeof memoryUser === "string" && /^[0-9a-f-]{36}$/i.test(memoryUser)
      ? memoryUser
      : ticket.tenant_id;

  await ensureMastraMemoryThread({
    tenantId: ticket.tenant_id,
    agentSlug: agent.slug,
    threadId: sessionId,
    resourceId: resource,
    title: ticket.title.trim().slice(0, 80) || "Task ticket",
    metadata: { source: "task-ticket" },
  });

  return {
    agentSlug: agent.slug,
    sessionId,
    memoryUser,
    memoryEmail,
    resource,
    content,
    promptText: prompt,
    attachments,
  };
}

async function markScheduleEnqueueFailed(
  admin: ReturnType<typeof supabaseAdmin>,
  ticketId: string,
  cron: string | null | undefined,
  message: string,
  tenantId: string,
): Promise<void> {
  const failedAt = new Date();
  // An enqueue failure (runtime waking, deploy blip) is the transient case
  // par excellence — give it the same bounded retry a failed run gets before
  // falling back to the next occurrence. The `queued`/`failed` run rows the
  // enqueue attempt left behind are what `planRunRetry` counts, so a runtime
  // that stays down exhausts the budget instead of retrying forever.
  const retry = await planRunRetry(admin, {
    tenantId,
    ticketId,
    cron: cron ?? null,
    failedAt: failedAt.toISOString(),
    errorText: message,
  });
  const reschedule = retry?.at ?? scheduleNextRun(cron ?? null, failedAt);
  await admin
    .from("task_tickets")
    .update({
      run_status: reschedule ? "pending" : "failed",
      last_run_at: failedAt.toISOString(),
      last_run_error: message.slice(0, 800),
      ...(reschedule ? { start_at: reschedule } : {}),
    })
    .eq("tenant_id", tenantId)
    .eq("id", ticketId);
}

/**
 * Free a ticket still locked `running` with no run left to free it (the
 * stale-run sweep finds these): the lock was taken but the invocation died
 * before a run row followed, or the run's reconcile never moved the ticket
 * on. No retry: with no run row behind it nothing would count the attempts,
 * so a ticket whose every enqueue dies would loop. A schedule waits for its
 * next occurrence, a Drive watch goes back to watching, and a one-off fails
 * where people can see it. Guarded on the very lock it judged, so a ticket
 * that moved on meanwhile is left alone. Returns whether it was released.
 */
export async function releaseOrphanedTicketLock(
  admin: ReturnType<typeof supabaseAdmin>,
  ticket: {
    id: string;
    tenant_id: string;
    trigger_kind: string;
    cron: string | null;
    last_run_at: string;
    assignee_agent_id: string | null;
  },
  message: string,
): Promise<boolean> {
  const watching = ticket.trigger_kind === "drive_watch";
  const next = watching ? null : scheduleNextRun(ticket.cron, new Date());
  const { data } = await admin
    .from("task_tickets")
    .update({
      run_status: watching || next ? "pending" : "failed",
      last_run_error: message.slice(0, 800),
      ...(next ? { start_at: next } : {}),
    })
    .eq("tenant_id", ticket.tenant_id)
    .eq("id", ticket.id)
    .eq("run_status", "running")
    .eq("last_run_at", ticket.last_run_at)
    .select("id")
    .maybeSingle();
  if (!data) return false;
  await appendTaskComment(admin, ticket.tenant_id, ticket.id, {
    agentId: ticket.assignee_agent_id,
    body: message,
  });
  return true;
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

async function ensureSessionVisibleToUser(
  admin: ReturnType<typeof supabaseAdmin>,
  sessionId: string,
  userId: string,
  sharedBy: string | null,
): Promise<void> {
  const { data } = await admin
    .from("chat_sessions")
    .select("user_id")
    .eq("id", sessionId)
    .maybeSingle();
  if (!data?.user_id || data.user_id === userId) return;
  await admin.from("chat_session_shares").upsert({
    session_id: sessionId,
    user_id: userId,
    shared_by: sharedBy,
  });
}

async function appendTaskComment(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  ticketId: string,
  input: { agentId?: string | null; authorId?: string | null; body: string },
): Promise<void> {
  await admin
    .from("task_comments")
    .insert({
      tenant_id: tenantId,
      ticket_id: ticketId,
      agent_id: input.agentId ?? null,
      author_id: input.authorId ?? null,
      body: input.body,
    });
}

async function updateBackgroundRunStatus(
  admin: ReturnType<typeof supabaseAdmin>,
  id: string,
  status: string,
  lastError?: string,
): Promise<void> {
  const now = new Date().toISOString();
  await admin
    .from("background_agent_runs")
    .update({
      status,
      updated_at: now,
      completed_at: status === "succeeded" || status === "failed" ? now : null,
      last_error: lastError ?? null,
    })
    .eq("id", id);
}

async function resolveUserEmail(
  admin: ReturnType<typeof supabaseAdmin>,
  userId: string | null,
): Promise<string | null> {
  if (!userId || !/^[0-9a-f-]{36}$/i.test(userId)) return null;
  try {
    const { data } = await admin.auth.admin.getUserById(userId);
    return data.user?.email ?? null;
  } catch {
    return null;
  }
}

// The kickoff prompt is surfaced to the user in the linked chat thread, so it's
// built in the run owner's stored locale (falling back to the workspace
// default) rather than always in English.
async function resolveUserLocale(
  admin: ReturnType<typeof supabaseAdmin>,
  userId: string | null,
): Promise<Locale> {
  if (!userId || !/^[0-9a-f-]{36}$/i.test(userId)) return DEFAULT_LOCALE;
  try {
    const { data } = await admin.auth.admin.getUserById(userId);
    return normalizeLocale(data.user?.user_metadata?.locale ?? DEFAULT_LOCALE);
  } catch {
    return DEFAULT_LOCALE;
  }
}
