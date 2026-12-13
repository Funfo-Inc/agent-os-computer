/**
 * Headless run stream reader.
 *
 * Chat holds an SSE connection open to
 * `/admin/background-runs/<runtimeRunId>/stream` for the run's lifetime.
 *
 * Headless paths (task tickets fired from `/api/tasks/<id>/run`, scheduled
 * cron dispatches, drive-watch triggers) return `202 Accepted` immediately
 * use this helper to play the role the browser plays during chat: open the same SSE, drain it, side-effect
 * `pending_approvals`, mirror status into `background_agent_runs`, and call
 * `reconcileTaskTicketRunById` on terminal status — exactly what
 * `/api/chat/runs/[runId]/stream` does for live chat reconnects.
 *
 * Call it from Next.js `after()` so the route returns 202 to the user while
 * the reader mirrors runtime state in the background, bounded by the route's
 * `maxDuration`.
 */
import {
  ensurePendingApprovalRow,
  extractApprovalCandidates,
  extractBackgroundRunStatus,
} from "@/lib/approvals/ingest";
import { reconcileDiscussionRunById } from "@/lib/discussion/run-registry";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import { reconcileTaskTicketRunById } from "@/lib/tasks/background-run-reconcile";

const TERMINAL_STATUSES = new Set([
  "succeeded",
  "failed",
  "cancelled",
  "timeout",
]);

// Slightly below the typical Vercel function `maxDuration` (800s) so we exit
// cleanly before the platform kills the function. Durable runs survive a
// premature reader detach — they just keep executing on the agent computer — so this
// is purely defensive.
const DEFAULT_TIMEOUT_MS = 780_000;

// If the upstream SSE drops (network blip, runtime restart), reconnect using
// `after=` to resume from where we left off so we don't replay deltas. Capped
// to a small budget to avoid hot-looping when the run is truly gone.
const MAX_RECONNECTS = 3;
const RECONNECT_DELAY_MS = 1_500;

export type KeepRuntimeWarmInput = {
  controlRunId: string;
  runtimeRunId: string;
  tenantId: string;
  agentId: string;
  sessionId: string | null;
  /** User the approval ingest should attribute created approval rows to. */
  userId: string | null;
  /** Optional override for the watchdog timeout, mainly for tests. */
  timeoutMs?: number;
};

/**
 * Resolves once the upstream run reaches a terminal status (and the
 * reconcile + status sync have run), the watchdog timeout fires, or the
 * reconnect budget is exhausted. Errors are swallowed and logged — failing to
 * keep the VM warm should never crash the calling Next.js route.
 */
export async function keepRuntimeWarm(input: KeepRuntimeWarmInput): Promise<void> {
  const watchdog = new AbortController();
  const timeout = setTimeout(
    () => watchdog.abort(new Error("keep-warm watchdog")),
    input.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );

  // Approval ingest dedupes inserts within one connection. Reset the set on
  // each reconnect so we don't suppress events we never actually saw.
  let lastStatus: string | null = null;
  let cursor = 0;
  let attempt = 0;

  try {
    while (attempt <= MAX_RECONNECTS && !watchdog.signal.aborted) {
      const approvalKeys = new Set<string>();
      let upstream: Response;
      try {
        const result = await tenantRuntimeFetch(
          input.tenantId,
          `/admin/background-runs/${encodeURIComponent(input.runtimeRunId)}/stream?after=${cursor}`,
          {
            method: "GET",
            signal: watchdog.signal,
          },
        );
        upstream = result.response;
      } catch (error) {
        if (watchdog.signal.aborted) return;
        console.warn(
          "[keep-runtime-warm] fetch failed",
          describeError(error),
          { controlRunId: input.controlRunId, attempt },
        );
        attempt += 1;
        await sleep(RECONNECT_DELAY_MS);
        continue;
      }

      if (!upstream.ok || !upstream.body) {
        // 404 is plausible if the run terminated before we connected and
        // the runtime already pruned hot caches; nothing to do.
        const text = await upstream.text().catch(() => "");
        console.warn("[keep-runtime-warm] upstream not-ok", {
          controlRunId: input.controlRunId,
          status: upstream.status,
          body: text.slice(0, 200),
        });
        if (upstream.status === 404) return;
        attempt += 1;
        await sleep(RECONNECT_DELAY_MS);
        continue;
      }

      const terminal = await drainStream({
        body: upstream.body,
        approvalKeys,
        cursorRef: { value: cursor },
        statusRef: { value: lastStatus },
        input,
        watchdog,
      });
      cursor = terminal.cursor;
      lastStatus = terminal.lastStatus;
      if (terminal.terminalStatus) {
        await syncStatus(input.controlRunId, terminal.terminalStatus);
        return;
      }
      if (watchdog.signal.aborted) return;

      // Upstream closed without a terminal status (runtime restart, network
      // blip). Reconnect with `after=` to skip already-drained events.
      attempt += 1;
      await sleep(RECONNECT_DELAY_MS);
    }
  } finally {
    clearTimeout(timeout);
  }
}

async function drainStream(input: {
  body: ReadableStream<Uint8Array>;
  approvalKeys: Set<string>;
  cursorRef: { value: number };
  statusRef: { value: string | null };
  input: KeepRuntimeWarmInput;
  watchdog: AbortController;
}): Promise<{ cursor: number; lastStatus: string | null; terminalStatus: string | null }> {
  const reader = input.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let terminalStatus: string | null = null;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      const complete = lines.join("\n");
      if (!complete) continue;

      input.cursorRef.value = advanceCursor(input.cursorRef.value, complete);
      await ingestApprovalsForRow(complete, input.approvalKeys, input.input);

      const status = extractBackgroundRunStatus(complete);
      if (status && status !== input.statusRef.value) {
        input.statusRef.value = status;
        await syncStatus(input.input.controlRunId, status);
        if (TERMINAL_STATUSES.has(status)) {
          terminalStatus = status;
        }
      }
      if (terminalStatus) break;
    }
  } catch (error) {
    if (input.watchdog.signal.aborted) {
      // Watchdog tripped — let the caller stop reconnecting.
      return {
        cursor: input.cursorRef.value,
        lastStatus: input.statusRef.value,
        terminalStatus,
      };
    }
    console.warn("[keep-runtime-warm] drain error", describeError(error), {
      controlRunId: input.input.controlRunId,
    });
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return {
    cursor: input.cursorRef.value,
    lastStatus: input.statusRef.value,
    terminalStatus,
  };
}

/**
 * Parse SSE frames for `seq` numbers and bump the cursor so a reconnect can
 * resume past already-handled events.
 */
function advanceCursor(current: number, chunk: string): number {
  let max = current;
  // The runtime stream emits one JSON object per SSE `data:` frame, each
  // carrying a `seq` integer (see `createRunStreamBody`).
  for (const rawLine of chunk.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.startsWith("data:")) continue;
    const payload = line.slice("data:".length).trim();
    if (!payload || payload === "[DONE]") continue;
    const match = /"seq"\s*:\s*(\d+)/.exec(payload);
    if (match) {
      const seq = Number.parseInt(match[1], 10);
      if (Number.isFinite(seq) && seq > max) max = seq;
    }
  }
  return max;
}

async function ingestApprovalsForRow(
  chunk: string,
  seen: Set<string>,
  input: KeepRuntimeWarmInput,
): Promise<void> {
  if (!input.sessionId || !input.agentId || !input.userId) return;
  for (const candidate of extractApprovalCandidates(chunk)) {
    const key = `${candidate.runId}:${candidate.toolCallId}:${candidate.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      await ensurePendingApprovalRow({
        tenantId: input.tenantId,
        agentId: input.agentId,
        sessionId: input.sessionId,
        userId: input.userId,
        candidate,
      });
    } catch (error) {
      console.warn(
        "[keep-runtime-warm] approval ingest failed",
        describeError(error),
        { controlRunId: input.controlRunId, toolCallId: candidate.toolCallId },
      );
    }
  }
}

async function syncStatus(controlRunId: string, status: string): Promise<void> {
  const now = new Date().toISOString();
  const patch: {
    status: string;
    updated_at: string;
    started_at?: string;
    completed_at?: string;
  } = { status, updated_at: now };
  if (status === "running") patch.started_at = now;
  if (TERMINAL_STATUSES.has(status)) patch.completed_at = now;
  try {
    await supabaseAdmin()
      .from("background_agent_runs")
      .update(patch)
      .eq("id", controlRunId);
  } catch (error) {
    console.warn(
      "[keep-runtime-warm] status sync failed",
      describeError(error),
      { controlRunId, status },
    );
    return;
  }
  if (TERMINAL_STATUSES.has(status)) {
    try {
      await reconcileTaskTicketRunById(supabaseAdmin(), controlRunId);
    } catch (error) {
      console.warn(
        "[keep-runtime-warm] task reconcile failed",
        describeError(error),
        { controlRunId, status },
      );
    }
    // A discussion mention's answer (topic, ticket channel, feed channel, …)
    // is posted the same way a ticket run's summary is: on terminal status,
    // from whichever observer sees it first.
    try {
      await reconcileDiscussionRunById(supabaseAdmin(), controlRunId);
    } catch (error) {
      console.warn(
        "[keep-runtime-warm] discussion reconcile failed",
        describeError(error),
        { controlRunId, status },
      );
    }
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    const cause = (error as { cause?: unknown }).cause;
    if (cause instanceof Error) {
      return `${error.message} (cause: ${cause.message})`;
    }
    return error.message;
  }
  return String(error);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
