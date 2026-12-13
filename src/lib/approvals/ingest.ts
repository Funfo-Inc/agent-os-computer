/** Legacy stream parsing. Approval suspension is retired: ingestion never
 * writes queue rows or emits actionable cards. Parsers remain for old logs. */

export type ApprovalIngestContext = {
  tenantId: string;
  agentId: string;
  sessionId: string;
  userId: string;
  /**
   * Per-connection set used to suppress duplicate inserts when Mastra
   * resends the same `tool-call-approval` event (e.g. when the run
   * replay window catches up). Pass a fresh `Set<string>` per stream.
   */
  seen: Set<string>;
};

/**
 * Normalized approval/suspend candidate, shared between SSE-driven
 * ingestion (`ingestApprovalEvents`) and the runtime push endpoint
 * (`POST /api/admin/approvals/ingest`). The SSE path derives this
 * from a parsed Mastra chunk; the push path receives it pre-built
 * from `apps/mastra-runtime`.
 */
export type ApprovalCandidate = {
  runId: string;
  toolCallId: string;
  toolName: string;
  args: unknown;
  kind: "tool-call-approval" | "tool-call-suspended";
};

export type EnsuredApprovalRow = {
  approvalId: string;
  /**
   * True when this call performed the INSERT, false when an existing
   * row was found. Useful for callers that want to log/observe
   * actually-new approvals separately from the idempotent no-op path.
   */
  created: boolean;
};

/** Compatibility no-op for older streams and stored event replays. */
export async function ensurePendingApprovalRow(input: {
  tenantId: string;
  agentId: string;
  sessionId: string;
  userId: string;
  candidate: ApprovalCandidate;
}): Promise<EnsuredApprovalRow | null> {
  // Kept as a no-op wire adapter for older agent computers and stored event
  // replays. Confirmation belongs to the conversation, never a queue.
  void input;
  return null;
}

/** Old callers can keep teeing their stream; no synthetic cards are added. */
export async function ingestApprovalEvents(_chunk: string, _input: ApprovalIngestContext): Promise<string[]> {
  return [];
}

/**
 * Pull every `tool-call-approval` / `tool-call-suspended` event out
 * of a buffered SSE chunk and return them as normalized candidates.
 * Used by `ingestApprovalEvents` for live streams and by the durable
 * reconnect backfill (which calls it against the runtime's NDJSON
 * event log replay).
 */
export function extractApprovalCandidates(chunk: string): ApprovalCandidate[] {
  const out: ApprovalCandidate[] = [];
  for (const parsed of extractStreamJsonObjects(chunk)) {
    const type = String(parsed.type ?? "");
    if (type !== "tool-call-approval" && type !== "tool-call-suspended") {
      continue;
    }
    const payload = isRecord(parsed.payload) ? parsed.payload : parsed;
    const toolCallId = String(
      payload.toolCallId ?? payload.tool_call_id ?? "",
    );
    if (!toolCallId) continue;
    const runId = String(parsed.runId ?? payload.runId ?? "");
    const toolName = String(payload.toolName ?? payload.tool_name ?? "tool");
    const args = payload.args ?? payload.arguments ?? payload.input ?? payload;
    out.push({
      runId,
      toolCallId,
      toolName,
      args,
      kind: type,
    });
  }
  return out;
}

/**
 * Pull the most recent `{ type: "status", status: "..." }` event out
 * of a buffered chunk. Returns `null` if no status frame is present.
 * Useful for keeping the control-plane `background_agent_runs.status`
 * column in sync with the runtime's view of the run.
 */
export function extractBackgroundRunStatus(chunk: string): string | null {
  let latest: string | null = null;
  for (const parsed of extractStreamJsonObjects(chunk)) {
    if (parsed.type !== "status") continue;
    const status = typeof parsed.status === "string" ? parsed.status : null;
    if (status) latest = status;
  }
  return latest;
}

export function extractStreamJsonObjects(
  chunk: string,
): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const rawLine of chunk.split(/\r?\n/)) {
    let line = rawLine.trimEnd();
    if (!line || line.startsWith(":") || line.startsWith("event:")) continue;
    if (line.startsWith("data:")) line = line.slice("data:".length).trimStart();
    if (!line || line === "[DONE]") continue;

    const dataStreamMatch = /^([0-9a-zA-Z]):(.*)$/.exec(line);
    if (dataStreamMatch) {
      const [, , payloadText] = dataStreamMatch;
      const parsed = parseJsonRecord(payloadText);
      if (parsed) out.push(parsed);
      continue;
    }

    const parsed = parseJsonRecord(line);
    if (parsed) out.push(parsed);
  }
  return out;
}

function parseJsonRecord(value: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(value) as unknown;
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
