import "server-only";

import { ingestApprovalEvents } from "@/lib/approvals/ingest";
import { createRunFold, snapshotBubbleId, type RunFoldSnapshot } from "@/lib/chat/run-fold";
import { forEachRunEventPage } from "@/lib/runtime/run-events";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { ChatMessage } from "@/components/shell/types";

export type RunSnapshotResult =
  | { ok: true; snapshot: RunFoldSnapshot; runtimeStatus: string | null }
  | { ok: false; status: number; error: string; body?: string };

/**
 * Fold a run's whole durable event log into the rows of its turn so far plus
 * the cursor to resume at — the server-rendered catch-up behind both
 * `GET /api/chat/runs/[runId]/snapshot` (a viewer attaching to a run) and the
 * transcript route's `activeRun.snapshot` (a page load that should show the
 * reply so far in its first paint, not after a second round of requests).
 *
 * The fold is the browser's own reducer (`src/lib/chat/run-fold.ts`), so the
 * rows are exactly what the live stream would have painted.
 *
 * `approvals` materializes `pending_approvals` rows for the run's approval
 * events and folds in the synthetic frames that make them renderable cards
 * (the reconnect path's approval backfill). Omit it for a read-only fold.
 */
export async function buildRunSnapshot(input: {
  tenantId: string;
  /** The control-plane run id — row ids derive from it. */
  runId: string;
  runtimeRunId: string;
  sessionId: string | null;
  approvals?: { agentId: string; sessionId: string; userId: string };
  signal?: AbortSignal;
}): Promise<RunSnapshotResult> {
  // Row ids must match what the client would have minted for this run, so a
  // seeded fold and a cold reconnect address the same region.
  const agentMsgId = snapshotBubbleId(input.runId);
  // The context ring needs the newest `step-finish` usage even when it sits
  // in the folded (pre-cursor) part of the log — the tail may never carry
  // another one (a run that finished between snapshot and stream carries no
  // tail at all).
  const fold = createRunFold({
    agentMsgId,
    // Display strings are the client's to choose (agent display name, local
    // time zone). Left empty here and re-stamped on arrival — see
    // `rehydrateRunFoldSnapshot`.
    agentName: "",
    now: () => "",
    runId: input.runId,
  });
  const seenApprovals = new Set<string>();
  // The log arrives a page at a time and each page is folded as it comes, so
  // a long run's log is never held whole here. If a later page cannot be
  // read, the fold stops at the last event it saw and the live stream picks
  // up from that cursor.
  const applyPage = async (events: Array<{ payload?: unknown }>) => {
    for (const event of events) {
      const payload = event?.payload;
      if (typeof payload !== "string" || !payload) continue;
      fold.applyChunk(payload);
      if (!input.approvals) continue;
      // Substring pre-filter: `ingestApprovalEvents` re-parses every line of
      // the payload, and approval events are vanishingly rare — skipping the
      // second parse for the other ~100% of events is most of this fold's CPU
      // on a long run. The two type strings are the only ones
      // `extractApprovalCandidates` matches.
      if (
        !payload.includes('"tool-call-approval"') &&
        !payload.includes('"tool-call-suspended"')
      ) {
        continue;
      }
      // Interleaved, not batched at the end: the synthetic frame has to land
      // where its `tool-call-approval` event did, or the card would sort after
      // work that actually happened later.
      const synthetic = await ingestApprovalEvents(payload, {
        tenantId: input.tenantId,
        agentId: input.approvals.agentId,
        sessionId: input.approvals.sessionId,
        userId: input.approvals.userId,
        seen: seenApprovals,
      });
      for (const line of synthetic) fold.applyChunk(line);
    }
  };
  const read = await forEachRunEventPage({
    tenantId: input.tenantId,
    runtimeRunId: input.runtimeRunId,
    signal: input.signal,
    onPage: applyPage,
  });
  if (!read.ok) {
    return { ok: false, status: 502, error: `runtime returned ${read.status}`, body: read.text.slice(0, 500) };
  }

  const snapshot = fold.snapshot();
  return {
    ok: true,
    snapshot: input.sessionId ? await withStoredApprovalDecisions(input.sessionId, snapshot) : snapshot,
    runtimeStatus: read.runStatus,
  };
}

/**
 * A folded approval card only knows the approval was requested. Whether it was
 * since approved or denied lives in `pending_approvals`, so stamp the stored
 * decision on — otherwise rejoining a thread would show a resolved approval as
 * still waiting for the operator.
 */
async function withStoredApprovalDecisions(
  sessionId: string,
  snapshot: RunFoldSnapshot,
): Promise<RunFoldSnapshot> {
  const pending = snapshot.rows.filter((row) => row.approval?.toolCallId);
  if (pending.length === 0) return snapshot;
  const { data, error } = await supabaseAdmin()
    .from("pending_approvals")
    .select("status, tool_call_id")
    .eq("session_id", sessionId)
    .in(
      "tool_call_id",
      pending.map((row) => row.approval!.toolCallId),
    )
    // Duplicate rows per tool_call_id can exist (the historical ingest
    // races); ascending order makes "last decided row wins" deterministic.
    .order("requested_at", { ascending: true });
  if (error || !data) return snapshot;
  const decisions = new Map<string, ChatMessage["approval"]>();
  for (const row of data as Array<{ status: string; tool_call_id: string | null }>) {
    if (!row.tool_call_id) continue;
    const decision =
      row.status === "approved" ? "approve" : row.status === "denied" ? "reject" : undefined;
    if (!decision) continue;
    decisions.set(row.tool_call_id, { toolCallId: row.tool_call_id, name: "", decision });
  }
  if (decisions.size === 0) return snapshot;
  return {
    ...snapshot,
    rows: snapshot.rows.map((row) => {
      const toolCallId = row.approval?.toolCallId;
      if (!toolCallId) return row;
      const decision = decisions.get(toolCallId)?.decision;
      if (!decision) return row;
      return { ...row, approval: { ...row.approval!, decision } };
    }),
  };
}
