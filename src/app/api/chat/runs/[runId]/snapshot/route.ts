import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { resolveChatRunForViewer } from "@/lib/chat/run-access";
import { buildRunSnapshot } from "@/lib/chat/run-snapshot-server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = Promise<{ runId: string }>;

/**
 * Server-rendered catch-up for a chat thread rejoining a run already in
 * flight.
 *
 * The browser used to reconnect at `?after=0`, which re-emitted the run's
 * entire durable event log — every text delta, every tool-input fragment —
 * and re-animated the turn frame by frame on top of a transcript hydration
 * was concurrently rewriting. Two writers appending into one array is where
 * the out-of-order and vanishing rows came from, and re-typing thousands of
 * deltas is where the lag came from.
 *
 * This endpoint folds the log ONCE, here, with the same reducer the browser
 * uses on live frames (`src/lib/chat/run-fold.ts`), and hands back the
 * finished rows plus the cursor to resume at. The client paints them in a
 * single commit and opens the stream at `?after=<lastSeq>` for the tail only.
 * It also collapses thousands of deltas into their final text, so the wire
 * payload is a fraction of the raw log.
 *
 * Approvals are materialized here too (the same `ingestApprovalEvents` the
 * live proxy runs): the raw log carries Mastra's `tool-call-approval` events,
 * which only become renderable approval cards once a `pending_approvals` row
 * exists and the synthetic `funfo-approval` frame is folded in beside them.
 * That makes this endpoint the reconnect path's approval backfill as well.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Params },
): Promise<Response> {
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
    return NextResponse.json(
      { error: "run is missing runtime metadata" },
      { status: 409, headers: NO_STORE },
    );
  }

  const built = await buildRunSnapshot({
    tenantId: tenant.tenantId,
    runId,
    runtimeRunId: run.runtime_run_id,
    sessionId: run.session_id,
    approvals:
      run.session_id && run.agent_id
        ? { agentId: run.agent_id, sessionId: run.session_id, userId: approvalUserId }
        : undefined,
    signal: request.signal,
  });
  if (!built.ok) {
    return NextResponse.json(
      { error: built.error, ...(built.body !== undefined ? { body: built.body } : {}) },
      { status: built.status, headers: NO_STORE },
    );
  }
  // The resume cursor travels only inside `snapshot.cursor` — one
  // authoritative copy on the wire, no top-level duplicate to drift.
  return NextResponse.json(
    {
      runId,
      status: built.runtimeStatus ?? run.status,
      snapshot: built.snapshot,
    },
    { headers: NO_STORE },
  );
}
