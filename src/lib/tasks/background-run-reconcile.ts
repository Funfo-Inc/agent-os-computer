import { fetchRunEvents } from "@/lib/runtime/run-events";
import type { Json, TaskTicketRunStatus, TaskTicketStatus } from "@/lib/supabase/types";
import { supabaseAdmin } from "@/lib/supabase/server";
import { nextCronOccurrence } from "@/lib/tasks/cron";
import { notifyTaskComment } from "@/lib/tasks/notifications";
import { RUNNABLE_TASK_STATUSES } from "@/lib/tasks/status";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

type TaskLinkedRunRow = {
  id: string;
  tenant_id: string;
  agent_id: string | null;
  task_ticket_id: string | null;
  status: string;
  completed_at: string | null;
  updated_at: string;
  last_error: string | null;
  metadata: Json;
  runtime_run_id: string | null;
  /** The chat thread this run wrote into. Absent on rows read before it was selected. */
  session_id?: string | null;
};

const TERMINAL_RUN_STATUSES = new Set(["succeeded", "failed", "cancelled", "timeout"]);
const SUMMARY_MAX_CHARS = 1500;

/**
 * Bounded transient-failure retry.
 *
 * A scheduled run that dies on a provider blip (an upstream 503 twenty seconds
 * into a model turn) used to forfeit the whole occurrence: reconcile lined up
 * the *next* cron firing, so a daily 23:00 digest lost its entire day. Instead,
 * a failed run whose error looks transient re-fires after a short backoff —
 * `start_at` is moved to `completedAt + backoff` and `run_status` back to
 * `pending`, so the normal dispatchers (runtime tick, watchdog cron) pick it up
 * with no new dispatch path.
 *
 * Attempt counting needs no schema: recent run rows for the ticket inside
 * `RUN_RETRY_WINDOW_MS` *are* the attempt log (manual "Run now" attempts count
 * too, which is what you want — a human already retrying shouldn't stack more
 * automated attempts on top). `queued` is included so enqueue attempts whose
 * runtime POST never resolved still consume budget instead of looping forever.
 */
const RUN_RETRY_BACKOFF_MINUTES = [5, 15, 30] as const;
const RUN_RETRY_WINDOW_MS = 60 * 60_000;
/**
 * Never schedule a retry landing this close to (or past) the next cron
 * occurrence — for tight crons the next firing *is* the retry, and two
 * dispatches racing the same slot would double-run the ticket.
 */
const RUN_RETRY_OCCURRENCE_MARGIN_MS = 30 * 60_000;
const RUN_ATTEMPT_STATUSES = ["failed", "timeout", "queued"];

/**
 * Errors that retrying cannot fix: configuration, auth, quota, and
 * over-budget-input failures. Everything else — overloads, 5xx, rate limits,
 * network resets, and errors we have no text for — is presumed transient;
 * the bounded attempt budget caps the cost of guessing wrong.
 */
const PERMANENT_RUN_ERROR_RE =
  /api.?key|authenticat|unauthoriz|forbidden|insufficient_quota|billing|model_not_found|does not exist|not found|content.?polic|context.?length|context window|invalid_request/i;

export function isRetryableRunError(text: string | null): boolean {
  if (!text) return true;
  return !PERMANENT_RUN_ERROR_RE.test(text);
}

export type RunRetryPlan = {
  /** ISO time the retry fires (the ticket's new `start_at`). */
  at: string;
  /** 1-based attempt number the retry will be (original run is attempt 1). */
  attempt: number;
  maxAttempts: number;
};

/**
 * Decide whether a failed run earns a retry, and when. Returns null when the
 * error is permanent, the attempt budget is spent, or the retry would crowd
 * the next cron occurrence.
 */
export async function planRunRetry(
  admin: SupabaseAdmin,
  input: {
    tenantId: string;
    ticketId: string;
    cron: string | null;
    /** Base time for both the attempt window and the backoff. */
    failedAt: string;
    errorText: string | null;
  },
): Promise<RunRetryPlan | null> {
  if (!isRetryableRunError(input.errorText)) return null;
  const failedMs = Date.parse(input.failedAt);
  if (!Number.isFinite(failedMs)) return null;

  const { data } = await admin
    .from("background_agent_runs")
    .select("id")
    .eq("tenant_id", input.tenantId)
    .eq("task_ticket_id", input.ticketId)
    .in("status", RUN_ATTEMPT_STATUSES)
    .gte("created_at", new Date(failedMs - RUN_RETRY_WINDOW_MS).toISOString());
  // A run longer than the window would miss its own row; it still was an attempt.
  const attempts = Math.max(1, data?.length ?? 0);
  const backoffMinutes = RUN_RETRY_BACKOFF_MINUTES[attempts - 1];
  if (backoffMinutes === undefined) return null;

  const retryMs = failedMs + backoffMinutes * 60_000;
  if (input.cron) {
    const nextOcc = nextCronOccurrence(input.cron, new Date(failedMs));
    if (nextOcc && retryMs >= Date.parse(nextOcc) - RUN_RETRY_OCCURRENCE_MARGIN_MS) return null;
  }
  return {
    at: new Date(retryMs).toISOString(),
    attempt: attempts + 1,
    maxAttempts: RUN_RETRY_BACKOFF_MINUTES.length + 1,
  };
}

export async function reconcileTaskTicketRunById(
  admin: SupabaseAdmin,
  runId: string,
): Promise<boolean> {
  if (!runId) return false;
  const { data, error } = await admin
    .from("background_agent_runs")
    .select(
      "id, tenant_id, agent_id, task_ticket_id, status, completed_at, updated_at, last_error, metadata, runtime_run_id, session_id",
    )
    .eq("id", runId)
    .maybeSingle();
  if (error || !data) return false;
  return reconcileTaskTicketRun(admin, data as TaskLinkedRunRow);
}

export async function reconcileTaskTicketRun(
  admin: SupabaseAdmin,
  run: TaskLinkedRunRow,
): Promise<boolean> {
  if (!run.task_ticket_id || !TERMINAL_RUN_STATUSES.has(run.status)) return false;

  const metadata = jsonRecord(run.metadata);
  const taskMeta = jsonRecord(metadata.task_ticket);
  if (typeof taskMeta.reconciled_at === "string") return false;

  const { data: ticket, error } = await admin
    .from("task_tickets")
    .select("id, tenant_id, status, trigger_kind, cron, watch_last_seen_at")
    .eq("tenant_id", run.tenant_id)
    .eq("id", run.task_ticket_id)
    .maybeSingle();
  if (error || !ticket) return false;

  // Claim the reconcile BEFORE any of the work below. Several observers notice
  // the same terminal run (stream drain, chat-stream route, UI-triggered probe,
  // runtime sweeper) and the `reconciled_at` read above is not a lock: the
  // window between it and the write stayed open across a ticket update and a
  // multi-second runtime read, so two observers would both post the completion
  // comment and both fan out its notification. The conditional update is the
  // lock — Postgres serializes it, so exactly one caller sees a row back.
  // Same shape as `reconcileTicketMentionRun` / `reconcileTopicAgentRun`.
  const claimedAt = new Date().toISOString();
  const { data: claimed } = await admin
    .from("background_agent_runs")
    .update({
      metadata: {
        ...metadata,
        task_ticket: { ...taskMeta, reconciled_at: claimedAt, reconciled_status: run.status },
      } satisfies Json,
    })
    .eq("id", run.id)
    .filter("metadata->task_ticket->>reconciled_at", "is", null)
    .select("id")
    .maybeSingle();
  if (!claimed) return false;

  const completedAt = run.completed_at ?? run.updated_at ?? new Date().toISOString();
  const failed = run.status === "failed" || run.status === "timeout";
  const cancelled = run.status === "cancelled";
  // The stream drain mirrors only `status` onto the control plane, so a failed
  // run's row usually carries no error text — the runtime event log has it.
  // Best-effort fetch: it feeds the retry gate's transient-vs-permanent call,
  // the ticket's `last_run_error`, and is stamped back onto the run row so
  // "failed, last_error: null" stops being the debugging experience.
  const fetchedError =
    failed && !run.last_error ? await fetchRunErrorText(run.tenant_id, run.runtime_run_id) : null;
  if (fetchedError) {
    await admin
      .from("background_agent_runs")
      .update({ last_error: fetchedError })
      .eq("id", run.id);
  }
  const errorText = run.last_error ?? fetchedError;
  const lastError =
    failed || cancelled
      ? (errorText ?? (cancelled ? "Agent run was cancelled." : "Agent run failed.")).slice(0, 800)
      : null;

  const patch: {
    run_status: TaskTicketRunStatus;
    last_run_at: string;
    last_run_error: string | null;
    status?: TaskTicketStatus;
    start_at?: string;
    watch_last_seen_at?: string;
  } = {
    run_status: run.status === "succeeded" ? "succeeded" : cancelled ? "skipped" : "failed",
    last_run_at: completedAt,
    last_run_error: lastError,
  };

  let nextRunAt: string | null = null;
  let retry: RunRetryPlan | null = null;
  let closedTicket = false;
  if (ticket.trigger_kind === "drive_watch") {
    patch.run_status = "pending";
    // Advance the high-water mark to the newest file's ready_at. Falls back to
    // the legacy created_at key for runs enqueued before the ready_at cutover.
    const newest =
      stringValue(taskMeta.drive_watch_newest_ready_at) ??
      stringValue(taskMeta.drive_watch_newest_created_at);
    if (newest) patch.watch_last_seen_at = newest;
  } else {
    // Transient-failure retry, `failed` only: `cancelled` is human intent and
    // `timeout` already consumed a full run budget — re-running would likely
    // just burn it again. Non-runnable tickets keep the "backlog pauses the
    // schedule" semantic: no retry is lined up for them.
    if (run.status === "failed" && RUNNABLE_TASK_STATUSES.includes(ticket.status)) {
      retry = await planRunRetry(admin, {
        tenantId: run.tenant_id,
        ticketId: ticket.id,
        cron: ticket.cron,
        failedAt: completedAt,
        errorText,
      });
    }
    if (retry) {
      patch.run_status = "pending";
      patch.start_at = retry.at;
    } else if (ticket.cron) {
      // `done` stops the schedule: the board status gates dispatch, so once a
      // human (or agent) closes the ticket, don't line up another occurrence.
      if (ticket.status !== "done") {
        nextRunAt = nextCronOccurrence(ticket.cron, new Date(completedAt));
        if (nextRunAt) {
          patch.run_status = "pending";
          patch.start_at = nextRunAt;
        }
      }
    } else if (run.status === "succeeded" && ticket.status !== "done") {
      // A one-shot schedule ticket that ran to success is finished work — move
      // it to Done so the board reflects reality instead of a stale column.
      patch.status = "done";
      closedTicket = true;
    }
  }

  const { error: updateError } = await admin
    .from("task_tickets")
    .update(patch)
    .eq("tenant_id", run.tenant_id)
    .eq("id", run.task_ticket_id);
  if (updateError) {
    // Hand the claim back so a later observer retries the whole reconcile —
    // this used to be a plain `return false` before the claim existed, and a
    // transient write failure must not cost the ticket its completion comment.
    // Safe to restore: nobody else can be inside the claim to race with.
    await releaseClaim(admin, run.id, metadata, taskMeta);
    return false;
  }

  // Fetch the agent's final assistant text from the runtime event log so
  // the Activity feed shows the actual outcome of the run, not just a
  // canned "finished successfully" string. Only attempted on success —
  // failure/cancel comments lean on `last_error` instead, and we never
  // block reconcile on a runtime hiccup.
  const summary =
    run.status === "succeeded"
      ? await fetchFinalAssistantSummary(run.tenant_id, run.runtime_run_id)
      : null;

  const commentBody = completionComment({
    status: run.status,
    triggerKind: ticket.trigger_kind,
    fileCount: numberValue(taskMeta.drive_watch_file_count),
    nextRunAt,
    retry,
    closedTicket,
    error: lastError,
    summary,
  });
  const commentId = await appendTaskComment(admin, run.tenant_id, run.task_ticket_id, {
    agentId: run.agent_id,
    body: commentBody,
  });
  await notifyTaskComment({
    admin,
    tenantId: run.tenant_id,
    ticketId: run.task_ticket_id,
    agentId: run.agent_id,
    body: commentBody,
    commentId,
    run: {
      status: run.status === "succeeded" ? "succeeded" : cancelled ? "cancelled" : "failed",
      sessionId: run.session_id ?? null,
      // What the Inbox shows under the task's name: the result itself, not
      // the sentence that says a run finished.
      preview: run.status === "succeeded" ? summary : lastError,
    },
  });

  return true;
}

/** Undo a claim taken above, restoring the run's pre-claim `task_ticket` meta. */
async function releaseClaim(
  admin: SupabaseAdmin,
  runId: string,
  metadata: Record<string, Json | undefined>,
  taskMeta: Record<string, Json | undefined>,
): Promise<void> {
  await admin
    .from("background_agent_runs")
    .update({ metadata: { ...metadata, task_ticket: taskMeta } satisfies Json })
    .eq("id", runId);
}

function completionComment(input: {
  status: string;
  triggerKind: string;
  fileCount: number | null;
  nextRunAt: string | null;
  retry: RunRetryPlan | null;
  closedTicket: boolean;
  error: string | null;
  summary: string | null;
}): string {
  if (input.status === "succeeded") {
    const header =
      input.triggerKind === "drive_watch"
        ? `Drive watch run finished successfully (${input.fileCount ?? 0} file${(input.fileCount ?? 0) === 1 ? "" : "s"}).`
        : "Agent run finished successfully.";
    const trimmed = trimSummary(input.summary);
    const footer = input.nextRunAt
      ? `Next run scheduled for ${input.nextRunAt}.`
      : input.closedTicket
        ? "Task moved to Done."
        : null;
    return [header, trimmed, footer].filter(Boolean).join("\n\n");
  }
  if (input.status === "cancelled") return "Agent run was cancelled.";
  const message = input.error ?? "unknown error";
  if (input.triggerKind === "drive_watch") {
    return `Drive watch run failed: ${message.slice(0, 500)}`;
  }
  if (input.retry) {
    return `Agent run failed: ${message.slice(0, 500)}. Retrying at ${input.retry.at} (attempt ${input.retry.attempt} of ${input.retry.maxAttempts}).`;
  }
  return input.nextRunAt
    ? `Agent run failed: ${message.slice(0, 500)}. Next run scheduled for ${input.nextRunAt}.`
    : `Agent run failed: ${message.slice(0, 500)}`;
}

function trimSummary(text: string | null): string | null {
  if (!text) return null;
  const cleaned = text.trim();
  if (cleaned.length === 0) return null;
  if (cleaned.length <= SUMMARY_MAX_CHARS) return cleaned;
  return `${cleaned.slice(0, SUMMARY_MAX_CHARS).trimEnd()}…`;
}

/** The frames `extractFinalAssistantText` reads. Asking for only these skips every tool result. */
const ASSISTANT_TEXT_FRAMES = ["text-start", "text-delta", "text-end"] as const;

/**
 * Pull the last assistant text block out of the runtime's NDJSON event log
 * for a terminal run. Used to surface the actual run outcome in the task
 * Activity feed instead of a canned "finished successfully" string, and to
 * turn a project-topic run into the agent's message in that topic.
 *
 * Strictly best-effort: any error (missing runtime_run_id,
 * 4xx/5xx, JSON parse failure, unexpected shape) returns `null` so the
 * caller still appends a sensible comment.
 */
export async function fetchFinalAssistantSummary(
  tenantId: string,
  runtimeRunId: string | null,
): Promise<string | null> {
  if (!runtimeRunId) return null;
  try {
    // An agent computer that does not know `types` answers with every event,
    // which reads the same: the other frames are skipped below.
    const events = await fetchRunEvents({ tenantId, runtimeRunId, types: ASSISTANT_TEXT_FRAMES });
    return events ? extractFinalAssistantText(events) : null;
  } catch {
    return null;
  }
}

/**
 * Pull the terminal error message for a failed run out of the runtime's
 * NDJSON event log. The stream drain only mirrors `status`, so this is
 * usually the sole place the actual failure text survives. Best-effort like
 * the summary fetch: any problem returns null and the caller falls back to
 * its canned message.
 */
export async function fetchRunErrorText(
  tenantId: string,
  runtimeRunId: string | null,
): Promise<string | null> {
  if (!runtimeRunId) return null;
  try {
    const events = await fetchRunEvents({ tenantId, runtimeRunId, types: ["error"] });
    return events ? extractRunErrorText(events) : null;
  } catch {
    return null;
  }
}

/**
 * The LAST `{"type":"error"}` event in the log — later errors supersede
 * earlier recovered ones. Runtime error events nest the message as
 * `payload.error.message`; some emitters flatten it to `error.message` or a
 * bare string, so all three shapes are read.
 */
export function extractRunErrorText(events: Array<{ payload?: unknown }>): string | null {
  let last: string | null = null;
  for (const ev of events) {
    if (typeof ev.payload !== "string" || ev.payload.length === 0) continue;
    for (const line of ev.payload.split("\n")) {
      if (!line.startsWith("data: ")) continue;
      const body = line.slice(6).trim();
      if (!body || body.startsWith("{\"seq\":")) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch {
        continue;
      }
      if (!parsed || typeof parsed !== "object") continue;
      const obj = parsed as { type?: unknown; payload?: unknown; error?: unknown };
      if (obj.type !== "error") continue;
      const message = errorMessageFrom(obj);
      if (message) last = message;
    }
  }
  return last;
}

function errorMessageFrom(event: { payload?: unknown; error?: unknown }): string | null {
  const container =
    event.payload && typeof event.payload === "object"
      ? (event.payload as { error?: unknown; message?: unknown })
      : (event as { error?: unknown; message?: unknown });
  const error = container.error;
  const raw =
    typeof error === "string"
      ? error
      : error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string"
        ? ((error as { message: string }).message)
        : typeof container.message === "string"
          ? container.message
          : null;
  if (!raw || raw.trim().length === 0) return null;
  return formatProviderError(raw);
}

/**
 * Model providers surface stream errors as a JSON envelope serialized into
 * the message string (e.g. `{"type":"error","error":{"type":
 * "service_unavailable_error","code":"server_is_overloaded","message":"…"}}`).
 * Compact it to `type/code: message` so `last_error` and task comments read
 * as a sentence, not escaped JSON. Non-JSON messages pass through trimmed.
 */
export function formatProviderError(raw: string): string {
  const trimmed = raw.trim().slice(0, 800);
  if (!trimmed.startsWith("{")) return trimmed;
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: { type?: unknown; code?: unknown; message?: unknown };
      message?: unknown;
    };
    const inner = parsed.error;
    if (inner && typeof inner === "object") {
      const label = [inner.type, inner.code]
        .filter((part): part is string => typeof part === "string" && part.length > 0)
        .join("/");
      const message = typeof inner.message === "string" ? inner.message : "";
      const text = [label, message].filter(Boolean).join(": ");
      if (text) return text.slice(0, 800);
    }
    if (typeof parsed.message === "string" && parsed.message.length > 0) {
      return parsed.message.slice(0, 800);
    }
  } catch {
    // fall through to the raw string
  }
  return trimmed;
}

/**
 * Walk the runtime event payloads and return the contents of the LAST
 * completed `text-start … text-delta* … text-end` block — that's the
 * agent's final visible assistant message after any tool calls and
 * intermediate "I'll do X" preambles.
 *
 * Each event's `payload` is the SSE frame the runtime appended to its
 * NDJSON log: `event: run-event\ndata: {"seq":N}\n\ndata: {…}\n\n`. We
 * parse only `data: {…}` lines that aren't the seq marker. If the final
 * text block never received a `text-end` (e.g. abort partway), we still
 * fall back to whatever deltas we collected.
 */
function extractFinalAssistantText(
  events: Array<{ payload?: unknown }>,
): string | null {
  let currentBlock: string[] | null = null;
  let lastClosedBlock: string | null = null;
  for (const ev of events) {
    if (typeof ev.payload !== "string" || ev.payload.length === 0) continue;
    for (const line of ev.payload.split("\n")) {
      if (!line.startsWith("data: ")) continue;
      const body = line.slice(6).trim();
      if (!body || body.startsWith("{\"seq\":")) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch {
        continue;
      }
      if (!parsed || typeof parsed !== "object") continue;
      const obj = parsed as { type?: unknown; payload?: { text?: unknown } };
      const type = typeof obj.type === "string" ? obj.type : null;
      if (type === "text-start") {
        currentBlock = [];
      } else if (type === "text-delta" && currentBlock !== null) {
        const text = typeof obj.payload?.text === "string" ? obj.payload.text : "";
        if (text) currentBlock.push(text);
      } else if (type === "text-end" && currentBlock !== null) {
        const joined = currentBlock.join("");
        if (joined.trim().length > 0) lastClosedBlock = joined;
        currentBlock = null;
      }
    }
  }
  if (lastClosedBlock) return lastClosedBlock;
  if (currentBlock) {
    const joined = currentBlock.join("");
    return joined.trim().length > 0 ? joined : null;
  }
  return null;
}

async function appendTaskComment(
  admin: SupabaseAdmin,
  tenantId: string,
  ticketId: string,
  input: { agentId?: string | null; authorId?: string | null; body: string },
): Promise<string | null> {
  const { data } = await admin
    .from("task_comments")
    .insert({
      tenant_id: tenantId,
      ticket_id: ticketId,
      agent_id: input.agentId ?? null,
      author_id: input.authorId ?? null,
      body: input.body,
    })
    .select("id")
    .maybeSingle();
  return (data as { id?: string } | null)?.id ?? null;
}

function jsonRecord(value: unknown): Record<string, Json | undefined> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, Json | undefined>)
    : {};
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
