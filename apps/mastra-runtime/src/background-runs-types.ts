// Shared types for the background-run subsystem.
// Extracted verbatim from background-runs.ts (no behavior change).

export type BackgroundRunStatus =
  | "queued"
  | "running"
  | "waiting_approval"
  | "succeeded"
  | "failed"
  | "cancelled";

export type BackgroundRunRecord = {
  version: 2;
  runId: string;
  /**
   * Opaque token stamped by the runtime process that last wrote this record.
   * On boot, `recoverOrphanedRuns` compares the stamp to `state.runtimeEpoch`
   * and fails any `queued`/`running` record that doesn't match — that's the
   * fail-fast crash-recovery path. There is no auto-retry.
   */
  runtimeEpoch?: string;
  controlRunId?: string;
  agentSlug: string;
  messages: unknown;
  options: {
    memory?: unknown;
    requestContext?: Record<string, unknown>;
    runtimeContext?: Record<string, unknown>;
  };
  status: BackgroundRunStatus;
  attempts: number;
  eventSeq: number;
  /**
   * Mastra's own per-stream run id, captured the first time it appears in a
   * stream chunk. This is the id the chat UI sends in
   * `POST /api/agents/:slug/approve-tool-call` — the runtime approve/decline
   * middleware uses it to find the right background-run record.
   */
  mastraRunId?: string;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
  lastError?: string;
  cancelRequestedAt?: string;
};

export type BackgroundRunEvent = {
  seq: number;
  type: "chunk" | "status" | "error" | "done";
  payload: string;
  createdAt: string;
};
