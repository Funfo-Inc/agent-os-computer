import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import {
  ensurePendingApprovalRow,
  extractApprovalCandidates,
  extractBackgroundRunStatus,
  ingestApprovalEvents,
} from "@/lib/approvals/ingest";
import { resolveChatRunForViewer } from "@/lib/chat/run-access";
import { supabaseAdmin } from "@/lib/supabase/server";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { fetchRunEvents } from "@/lib/runtime/run-events";
import { reconcileTaskTicketRunById } from "@/lib/tasks/background-run-reconcile";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 800;

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = Promise<{ runId: string }>;

/**
 * Durable run reconnect proxy. The browser hits this endpoint when it
 * mounts a chat thread that already has a background run streaming on
 * the agent computer (e.g. after a refresh or a thread switch). It proxies
 * the upstream NDJSON event stream as-is, but also peels off
 * `tool-call-approval` / `tool-call-suspended` events so:
 *
 *   1. The control-plane `pending_approvals` row gets created /
 *      reconciled (so the audit + inbox surfaces the approval), and
 *   2. A `funfo-approval` SSE frame is appended to the downstream
 *      body so the in-thread approval card renders live, the same
 *      way it does for the initial POST /api/chat send.
 *
 * Without this, refresh hydration (via `repairMissingApprovals`) is
 * the only path that materializes the card, which is exactly the
 * "card only appears after refresh" symptom users hit.
 */
export async function GET(request: NextRequest, { params }: { params: Params }): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  const { runId } = await params;
  const resolved = await resolveChatRunForViewer({
    runId,
    tenantId: tenant.tenantId,
    userId: tenant.userId,
  });
  if (!resolved.ok) {
    return NextResponse.json(
      { error: resolved.error },
      { status: resolved.status, headers: NO_STORE },
    );
  }
  const { run, approvalUserId } = resolved;
  if (!run.runtime_run_id) {
    return NextResponse.json({ error: "run is missing runtime metadata" }, { status: 409, headers: NO_STORE });
  }

  // Belt-and-suspenders backfill against the runtime's NDJSON event
  // log. The runtime pushes approval rows inline via
  // `POST /api/admin/approvals/ingest`, but a transient push failure
  // (network blip, control-plane restart) would otherwise leave a
  // permanently-missing `pending_approvals` row that the user can never
  // act on. This one-shot scan recovers from that.
  //
  // Cold opens (`after=0`) await it — those clients render straight from
  // this response, so the row must exist first. Cursor resumes run it
  // fire-and-forget instead of skipping it: a resume usually means the
  // snapshot route already materialized the approvals, but NOT always —
  // the initial send's mid-run reconnect arrives at `after><seq>` without
  // ever touching the snapshot route, and it is exactly the
  // connection-drop case this backfill exists for. Off the await path it
  // costs the waiting tail nothing.
  const after = request.nextUrl.searchParams.get("after") ?? "0";
  const isColdReconnect = !(Number(after) > 0);
  if (run.session_id && run.agent_id) {
    const backfill = backfillMissedApprovals({
      runtimeRunId: run.runtime_run_id,
      tenantId: tenant.tenantId,
      agentId: run.agent_id,
      sessionId: run.session_id,
      userId: approvalUserId,
    });
    if (isColdReconnect) await backfill;
  }

  const { response: upstream } = await tenantRuntimeFetch(
    tenant.tenantId,
    `/admin/background-runs/${encodeURIComponent(run.runtime_run_id)}/stream?after=${encodeURIComponent(after)}`,
    { signal: request.signal },
  );
  if (!upstream.ok || !upstream.body) {
    const text = await upstream.text().catch(() => "");
    return NextResponse.json(
      { error: `runtime returned ${upstream.status}`, body: text.slice(0, 500) },
      { status: 502, headers: NO_STORE },
    );
  }

  // The reconnect proxy serves the same control-plane bookkeeping as
  // the POST /api/chat pass-through (approval row creation, run status
  // sync, and synthetic `funfo-approval` SSE frames the chat parser
  // recognises). We can only do this if the row already has the
  // metadata we need to insert against — session_id + agent_id are
  // both required by the pending_approvals schema, and an older row
  // that pre-dates this migration could be missing them.
  const sessionId = run.session_id;
  const agentId = run.agent_id;
  if (!sessionId || !agentId) {
    return new Response(upstream.body, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Background-Run-Id": runId,
        "X-Background-Run-Status": run.status,
      },
    });
  }

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const upstreamReader = upstream.body.getReader();
  const approvalKeys = new Set<string>();
  let approvalBuffer = "";
  let lastRunStatus: string | null = null;

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await upstreamReader.read();
        if (done) {
          const trailing = approvalBuffer.trim();
          approvalBuffer = "";
          if (trailing) {
            const synthetic = await ingestApprovalEvents(trailing, {
              tenantId: tenant.tenantId,
              agentId,
              sessionId,
              userId: approvalUserId,
              seen: approvalKeys,
            });
            for (const line of synthetic) {
              controller.enqueue(encoder.encode(line));
            }
          }
          controller.close();
          return;
        }
        const chunk = decoder.decode(value, { stream: true });
        // Forward the raw upstream bytes BEFORE the approval scan and its
        // Supabase writes — a slow insert must add latency to the approval
        // card, not to every text delta. Buffer until the next newline so
        // we never hand a partial JSON event to the ingester.
        controller.enqueue(encoder.encode(chunk));
        approvalBuffer += chunk;
        const lines = approvalBuffer.split(/\r?\n/);
        approvalBuffer = lines.pop() ?? "";
        const completeApprovalChunk = lines.join("\n");
        const synthetic = completeApprovalChunk
          ? await ingestApprovalEvents(completeApprovalChunk, {
              tenantId: tenant.tenantId,
              agentId,
              sessionId,
              userId: approvalUserId,
              seen: approvalKeys,
            })
          : [];
        const observedStatus = extractBackgroundRunStatus(completeApprovalChunk);
        if (observedStatus && observedStatus !== lastRunStatus) {
          lastRunStatus = observedStatus;
          await updateBackgroundRunStatus(runId, observedStatus);
        }
        for (const line of synthetic) {
          controller.enqueue(encoder.encode(line));
        }
      } catch (err) {
        controller.error(err);
      }
    },
    async cancel() {
      // Detach only the local viewer. The runtime-side run keeps
      // running and writing to Mastra memory + the durable event log.
      await upstreamReader.cancel().catch(() => undefined);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Background-Run-Id": runId,
      "X-Background-Run-Status": run.status,
    },
  });
}

/**
 * One-shot reconciliation of `pending_approvals` rows against the
 * runtime's durable NDJSON event log for this run. Insurance against
 * the runtime push path missing a `tool-call-approval` event — e.g.
 * a transient network blip between the agent computer and Next.js the moment
 * a suspension fires. We do NOT emit synthetic `funfo-approval`
 * frames here: the live SSE proxy below still re-ingests every
 * chunk as it replays past `after=`, and the chat hydration path
 * picks up existing rows for any approvals that were created before
 * the user opened the tab. So this strictly fixes "row missing" and
 * relies on existing mechanisms for "card appears".
 */
/** The frames `extractApprovalCandidates` reads. */
const APPROVAL_FRAMES = ["tool-call-approval", "tool-call-suspended"] as const;

async function backfillMissedApprovals(input: {
  runtimeRunId: string;
  tenantId: string;
  agentId: string;
  sessionId: string;
  userId: string;
}): Promise<void> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4_000);
    // Only the approval frames: the rest of the log (tool results above all)
    // is of no use here. An agent computer that does not know `types` answers
    // with everything, and the candidates are picked out of it just the same.
    const events = await fetchRunEvents({
      tenantId: input.tenantId,
      runtimeRunId: input.runtimeRunId,
      types: APPROVAL_FRAMES,
      signal: ctrl.signal,
    }).finally(() => clearTimeout(timer));
    if (!events) return;
    const seen = new Set<string>();
    for (const ev of events) {
      if (typeof ev?.payload !== "string") continue;
      for (const candidate of extractApprovalCandidates(ev.payload)) {
        const key = `${candidate.runId}:${candidate.toolCallId}:${candidate.kind}`;
        if (seen.has(key)) continue;
        seen.add(key);
        await ensurePendingApprovalRow({
          tenantId: input.tenantId,
          agentId: input.agentId,
          sessionId: input.sessionId,
          userId: input.userId,
          candidate,
        });
      }
    }
  } catch (err) {
    console.error(
      "[chat.stream] backfill missed approvals failed:",
      err instanceof Error ? err.message : err,
    );
  }
}

async function updateBackgroundRunStatus(id: string, status: string): Promise<void> {
  const now = new Date().toISOString();
  const patch: {
    status: string;
    updated_at: string;
    started_at?: string;
    completed_at?: string;
  } = { status, updated_at: now };
  if (status === "running") patch.started_at = now;
  if (
    status === "succeeded" ||
    status === "failed" ||
    status === "cancelled" ||
    status === "timeout"
  ) {
    patch.completed_at = now;
  }
  await supabaseAdmin().from("background_agent_runs").update(patch).eq("id", id);
  if (
    status === "succeeded" ||
    status === "failed" ||
    status === "cancelled" ||
    status === "timeout"
  ) {
    await reconcileTaskTicketRunById(supabaseAdmin(), id);
  }
}
