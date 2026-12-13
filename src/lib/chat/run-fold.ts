import {
  assistantErrorPayloadFromProse,
  composeAssistantErrorBody,
  AGENT_OS_QUEUED_RUN_MARKER,
  AGENT_OS_QUEUED_THREAD_RUN_MARKER,
  healStaleRunningToolCalls,
  runtimeErrorsAreSimilar,
  settleReasoning,
} from "@/components/chat/message-transforms";
import {
  extractAgentOsApprovals,
  extractMastraErrorEvents,
  extractMastraReasoningEvents,
  extractMastraStatusEvents,
  extractMastraTextDelta,
  extractMastraToolEvents,
  extractRunEventSeq,
  extractSteerEvents,
  type MastraStatusEvent,
  type SteerEvent,
  normalizeToolValue,
  prettyJson,
} from "@/components/chat/stream-parsers";
import type {
  ChatMessage,
  ChatToolCall,
  MastraReasoningEvent,
  MastraToolEvent,
} from "@/components/shell/types";

/**
 * The reducer that turns a background run's SSE event log into the rows a
 * chat thread renders — extracted from the streaming hook so the SAME fold
 * runs in three places:
 *
 *   1. the browser, applying live frames as they arrive;
 *   2. the control plane, folding a run's whole durable log into a snapshot
 *      when a client rejoins a thread mid-run (`/api/chat/runs/:id/snapshot`);
 *   3. tests.
 *
 * The fold owns exactly one contiguous **region** of the transcript: the rows
 * belonging to one assistant turn, all of them keyed off `agentMsgId` (the
 * placeholder bubble's id) and emitted in event order. The caller splices that
 * region into the conversation wholesale. Nothing outside the fold reorders,
 * merges, or drops rows inside it, which is what makes a rejoin render the
 * same sequence the live stream did.
 *
 * Ordering policy: **emission order**, always. Text and tool rows are appended
 * as their frames arrive; a tool result updates its row in place. There is no
 * timestamp sorting and no insert-before logic anywhere in here.
 *
 * One kind of row in the region is not the agent's: a message the sender
 * steered into the running reply (docs/chat-follow-up-steer.md). It is drawn
 * as a user bubble at the point in the stream where the agent read it, so what
 * the agent wrote before it stays above and its answer follows below. It is a
 * row of this turn like any other (`steerId` marks it); it starts no turn.
 */

/** Serializable reducer bookkeeping — everything needed to resume a fold. */
export type RunFoldCursor = {
  /**
   * Highest run-event seq whose payload has been applied. This is the value
   * to pass as `?after=` when resuming the stream: the runtime replays
   * strictly greater seqs, so nothing is re-applied and nothing is skipped.
   */
  lastAppliedSeq: number;
  /**
   * Seq marker seen with its payload line not yet processed. Only non-null
   * mid-chunk; carried so a chunk boundary between a marker and its payload
   * doesn't lose the cursor.
   */
  pendingSeq: number | null;
  textCount: number;
  activeTextId: string | null;
  placeholderConsumed: boolean;
  queuedPlaceholderActive: boolean;
  toolNames: Record<string, string>;
  approvalIds: string[];
  lastFailedToolRowId: string | null;
  /**
   * Steered messages the run gave back unread. Carried in the cursor so a
   * viewer that jumps to a snapshot past the frame that named them still
   * learns of it (the read ones need no such list: they are rows).
   */
  steerWithdrawnIds: string[];
};

/** A fold's complete state: the rendered region plus the cursor to continue it. */
export type RunFoldSnapshot = {
  rows: ChatMessage[];
  cursor: RunFoldCursor;
};

export type RunFold = {
  /**
   * Apply a chunk of SSE text. The caller must only pass COMPLETE lines
   * (split on the last newline); a partial JSON frame is dropped, not
   * buffered, exactly as the stream reader has always done.
   */
  applyChunk(chunk: string): void;
  /** The region's rows, in emission order. Treat as read-only. */
  rows(): ChatMessage[];
  /** Rows + cursor, for handing a resumable fold across the wire. */
  snapshot(): RunFoldSnapshot;
  lastAppliedSeq(): number;
  /** True (and clears) when rows changed since the last call — drives commits. */
  takeChanged(): boolean;
  /**
   * Close the turn: settle reasoning, mark rows complete, heal tool rows the
   * stream never resulted, and drop an empty reconnect shell. Returns the
   * final rows (also stored, so `rows()` agrees afterwards).
   */
  finalize(): ChatMessage[];
  /**
   * True while the fold is frozen on a seq gap (`strictSeq` only): a marker
   * skipped past `lastAppliedSeq + 1` and every line since has been
   * swallowed. The caller should resume the stream at `lastAppliedSeq()`
   * and call `resumeAfterSeqGap` before feeding the replay.
   */
  hasSeqGap(): boolean;
  /**
   * Unfreeze after a seq gap. With `tolerate`, the next gap detected at the
   * CURRENT cursor is accepted instead of freezing again — the caller's
   * signal that a resume already retried this exact gap, so the event is
   * permanently missing and waiting for it would loop forever.
   */
  resumeAfterSeqGap(options?: { tolerate?: boolean }): void;
  /**
   * Jump to a fresher fold of the same run: the server's snapshot, fetched
   * when a dropped connection resumes. Rows and cursor become the
   * snapshot's, so whatever happened while the viewer was away paints in one
   * step instead of being replayed event by event, and the stream resumes
   * past the snapshot's cursor. Row ids are re-keyed from the snapshot's
   * bubble (`snapshotBubbleId`) to this fold's, so the region and its React
   * keys stay put; rows this view already showed keep their display time.
   * Returns false (and changes nothing) unless the snapshot is ahead of this
   * fold, or when the fold has no run id to match it to.
   */
  reseed(snapshot: RunFoldSnapshot): boolean;
};

/**
 * The bubble id the snapshot route folds a run under. Its rows are keyed off
 * it — the same ids a rejoining thread mints for the run — and a fold under a
 * different bubble (a send's own, the Project dock's) re-keys them on
 * `reseed`.
 */
export function snapshotBubbleId(runId: string): string {
  return `agent_reconnect_${runId}`;
}

function emptyRunFoldCursor(): RunFoldCursor {
  return {
    lastAppliedSeq: 0,
    pendingSeq: null,
    textCount: 0,
    activeTextId: null,
    placeholderConsumed: false,
    queuedPlaceholderActive: false,
    toolNames: {},
    approvalIds: [],
    lastFailedToolRowId: null,
    steerWithdrawnIds: [],
  };
}

/** The row id a steered message gets inside the region of `agentMsgId`. */
export function steerRowId(agentMsgId: string, steerId: string): string {
  return `${agentMsgId}_steer_${steerId}`;
}

export function createRunFold(input: {
  /** Id of the turn's placeholder bubble; every row id derives from it. */
  agentMsgId: string;
  /** Display name stamped on rows this fold creates. */
  agentName: string;
  /**
   * Display-time provider (HH:MM), called once per row the fold creates so a
   * long multi-step turn's bubbles carry the time each step actually
   * happened. The snapshot route passes `() => ""` — display strings are the
   * client's, stamped by `rehydrateRunFoldSnapshot` on arrival.
   */
  now: () => string;
  /** Durable run id, stamped on every row so hydration can spot the region. */
  runId?: string | null;
  /** Resume from a previous fold (typically a server-rendered snapshot). */
  seed?: RunFoldSnapshot | null;
  /** Fired once per tool call that completes without error. */
  onToolSettled?: (toolName: string, toolCallId: string) => void;
  /**
   * Fired once per steered message this fold learns the fate of: `read` when
   * the agent took it in (its row is in the region from that moment),
   * `withdrawn` when the run gave it back unread. The sender's composer is
   * holding the message until one of the two arrives.
   */
  onSteerSettled?: (steerId: string, outcome: "read" | "withdrawn") => void;
  /**
   * Durable-run seqs are dense (every event is logged, +1 each), so a
   * marker that skips past `lastAppliedSeq + 1` means the transport lost an
   * event — historically a runtime tail catching the log mid-append. With
   * `strictSeq`, the fold freezes at the gap instead of applying past it
   * (`hasSeqGap()` flips true and later chunks are swallowed), so a caller
   * that can resume at the cursor gets the missing event replayed instead
   * of silently rendering a turn with a hole in it. Only enable when a
   * resume path exists — the browser streaming hook with `reconnect`.
   */
  strictSeq?: boolean;
}): RunFold {
  const { agentMsgId, agentName, now, runId = null, strictSeq = false } = input;
  const cursor: RunFoldCursor = input.seed
    ? { ...emptyRunFoldCursor(), ...input.seed.cursor }
    : emptyRunFoldCursor();
  // `cursor.toolNames` is the single home for name lookups (a plain record —
  // the fold's row counts make Map indirection pointless), and the approval
  // dedupe set serializes into `cursor.approvalIds` only inside `snapshot()`,
  // so there is no second copy to forget to update.
  const seenApprovalIds = new Set<string>(cursor.approvalIds);
  // Side-effect dedupe. Deliberately NOT part of the serialized cursor: a
  // resumed fold never re-applies the events it was seeded past, and a
  // freshly-mounted client refreshes those panels anyway.
  const settledToolCallIds = new Set<string>();
  // Steers already reported through `onSteerSettled`. Starts empty even on a
  // seeded fold, and `reportSeededSteers` below reports what the seed holds:
  // unlike a tool panel, nothing else would tell the composer.
  const settledSteerIds = new Set<string>();
  const settleSteer = (steerId: string, outcome: "read" | "withdrawn"): void => {
    if (settledSteerIds.has(steerId)) return;
    settledSteerIds.add(steerId);
    input.onSteerSettled?.(steerId, outcome);
  };
  // Seq-gap freeze state (see `strictSeq`). Transport-transient on purpose:
  // a snapshot hands rows + cursor to a fresh fold, and that fold's caller
  // owns its own gap handling.
  let frozenBySeqGap = false;
  let tolerateGapAt: number | null = null;

  let rows: ChatMessage[] = input.seed
    ? input.seed.rows.slice()
    : [
        {
          id: agentMsgId,
          author: agentName,
          role: "agent",
          time: now(),
          body: "",
          status: "streaming",
          ...(runId ? { runId } : {}),
        },
      ];
  // A seeded fold starts dirty on purpose: its rows are the server-rendered
  // catch-up the caller has not committed yet. Starting clean would leave the
  // whole turn unpainted until the first tail event — and a run that finished
  // between the snapshot and the stream has no tail at all.
  let changed = Boolean(input.seed);

  const touch = () => {
    changed = true;
  };
  // A seed's settled steers are reported once the fold is built (bottom of
  // this function): the composer must hear of them whichever way the rows
  // arrived.

  const indexOfRow = (id: string): number => rows.findIndex((row) => row.id === id);

  const patchRow = (id: string, patch: (row: ChatMessage) => ChatMessage): void => {
    const idx = indexOfRow(id);
    if (idx === -1) return;
    rows[idx] = patch(rows[idx]);
    touch();
  };

  const newRow = (id: string, extra: Partial<ChatMessage>): ChatMessage => ({
    id,
    author: agentName,
    role: "agent",
    time: now(),
    createdAt: new Date().toISOString(),
    body: "",
    ...(runId ? { runId } : {}),
    ...extra,
  });

  /**
   * Allocate (or reuse) the streaming bubble for the current step. The first
   * content of the turn — text OR reasoning — fills the placeholder; later
   * steps append a fresh bubble. Reasoning and text share one bubble so a
   * "Thinking…" pill upgrades into the answer in place rather than spawning a
   * phantom row.
   */
  const ensureActiveTextRow = (): string => {
    if (cursor.activeTextId) return cursor.activeTextId;
    cursor.textCount += 1;
    if (!cursor.placeholderConsumed) {
      cursor.placeholderConsumed = true;
      cursor.activeTextId = agentMsgId;
      const queued = cursor.queuedPlaceholderActive;
      cursor.queuedPlaceholderActive = false;
      // Stamped when content starts, not when the placeholder was drawn: the
      // reply's hover time is when the agent began writing it.
      patchRow(agentMsgId, (row) => ({
        ...row,
        body: queued ? "" : row.body,
        status: "streaming",
        createdAt: new Date().toISOString(),
      }));
      return agentMsgId;
    }
    const textMsgId = `${agentMsgId}_text_${cursor.textCount}`;
    cursor.activeTextId = textMsgId;
    rows.push(newRow(textMsgId, { status: "streaming" }));
    touch();
    return textMsgId;
  };

  const appendText = (delta: string): void => {
    const targetId = ensureActiveTextRow();
    patchRow(targetId, (row) => ({
      ...row,
      body: `${row.body ?? ""}${delta}`,
      status: "streaming",
    }));
  };

  const finalizeActiveText = (): void => {
    const targetId = cursor.activeTextId;
    if (!targetId) return;
    cursor.activeTextId = null;
    const idx = indexOfRow(targetId);
    if (idx === -1) return;
    const row = rows[idx];
    const hasBody = (row.body ?? "").length > 0;
    // Keep a reasoning-only bubble when the provider actually streamed
    // thinking text (Anthropic / verified OpenAI); drop empty ones so a
    // marker-only "Thinking…" window doesn't leave a blank row behind.
    const hasReasoningText = (row.reasoning?.text ?? "").length > 0;
    const settled = row.reasoning ? settleReasoning(row.reasoning) : undefined;
    if (hasBody || hasReasoningText) {
      rows[idx] = { ...row, status: "complete", reasoning: settled };
    } else {
      rows.splice(idx, 1);
    }
    touch();
  };

  const applyReasoning = (event: MastraReasoningEvent): void => {
    if (event.kind === "end") {
      const targetId = cursor.activeTextId;
      if (!targetId) return;
      patchRow(targetId, (row) =>
        row.reasoning ? { ...row, reasoning: settleReasoning(row.reasoning) } : row,
      );
      return;
    }
    const targetId = ensureActiveTextRow();
    const deltaText = event.kind === "delta" ? event.text : "";
    patchRow(targetId, (row) => ({
      ...row,
      status: "streaming",
      reasoning: {
        text: `${row.reasoning?.text ?? ""}${deltaText}`,
        active: true,
        // Reopening after an `end` starts a fresh window; its time
        // accumulates onto durationMs when it settles.
        startedAt: row.reasoning?.active ? row.reasoning.startedAt : Date.now(),
        durationMs: row.reasoning?.durationMs,
      },
    }));
  };

  const mergeToolInput = (previous: unknown, event: MastraToolEvent): unknown => {
    if ("input" in event && event.input !== undefined) return normalizeToolValue(event.input);
    if (!("inputDelta" in event) || !event.inputDelta) return previous;
    const previousText =
      typeof previous === "string"
        ? previous
        : previous === undefined
          ? ""
          : prettyJson(previous);
    return normalizeToolValue(`${previousText}${event.inputDelta}`);
  };

  const upsertToolCall = (event: MastraToolEvent): void => {
    finalizeActiveText();
    if (event.kind === "start" && event.name) {
      cursor.toolNames[event.toolCallId] = event.name;
    }
    const toolMsgId = `${agentMsgId}_tool_${event.toolCallId}`;
    const existingIdx = rows.findIndex(
      (row) => row.id === toolMsgId || row.toolCall?.toolCallId === event.toolCallId,
    );
    const previousTool = existingIdx === -1 ? undefined : rows[existingIdx].toolCall;
    const name =
      event.kind === "start" ? event.name : (previousTool?.name ?? "workspace_tool");
    const toolCall: ChatToolCall = {
      toolCallId: event.toolCallId,
      name,
      status:
        event.kind === "result"
          ? event.error
            ? "err"
            : "ok"
          : event.kind === "end"
            ? previousTool?.status === "err"
              ? "err"
              : "ok"
            : // A progress update says "still going", but never RE-opens a call
              // that already settled: a late-delivered update must not put a
              // finished dispatch back to work.
              event.kind === "progress"
              ? (previousTool?.status ?? "running")
              : "running",
      dispatch:
        event.kind === "progress"
          ? {
              id: event.dispatchId,
              ...(event.progress ? { progress: event.progress } : previousTool?.dispatch?.progress ? { progress: previousTool.dispatch.progress } : {}),
              agent: event.agent,
              step: event.step,
              stepIndex: event.stepIndex,
              // Replaced wholesale each update: args describe THIS step, so
              // an args-less step must not wear the previous step's detail.
              stepArgs: event.stepArgs ?? null,
              phase: event.phase ?? null,
              queuePosition: event.phase === "queued" ? (event.queuePosition ?? null) : null,
            }
          : previousTool?.dispatch,
      input:
        event.kind === "start" || event.kind === "args"
          ? mergeToolInput(previousTool?.input, event)
          : previousTool?.input,
      output: event.kind === "result" ? (event.output ?? null) : previousTool?.output,
      error: event.kind === "result" ? event.error : previousTool?.error,
    };

    let rowId: string;
    if (existingIdx !== -1) {
      rows[existingIdx] = { ...rows[existingIdx], toolCall };
      rowId = rows[existingIdx].id;
    } else if (!cursor.placeholderConsumed && indexOfRow(agentMsgId) !== -1) {
      // First content of the turn → fill the placeholder in place so we don't
      // render a phantom empty agent row above the card.
      cursor.placeholderConsumed = true;
      const placeholderIdx = indexOfRow(agentMsgId);
      rows[placeholderIdx] = newRow(toolMsgId, { toolCall });
      rowId = toolMsgId;
    } else {
      cursor.placeholderConsumed = true;
      rows.push(newRow(toolMsgId, { toolCall }));
      rowId = toolMsgId;
    }
    touch();
    if (event.kind === "result" && event.error) {
      cursor.lastFailedToolRowId = rowId;
    }

    // Dedupe the settled notification per call: both a `result` and a separate
    // `end` frame can arrive for the same tool.
    if (event.kind === "result" && !event.error && !settledToolCallIds.has(event.toolCallId)) {
      settledToolCallIds.add(event.toolCallId);
      const settledName = cursor.toolNames[event.toolCallId];
      if (settledName) input.onToolSettled?.(settledName, event.toolCallId);
    }
  };

  /**
   * A steered message, at the point the agent read it: close the bubble the
   * agent was writing and put the message under it. What the agent says next
   * opens a fresh bubble below, the same way text after a tool card does.
   */
  const applySteer = (event: SteerEvent): void => {
    if (event.kind === "withdrawn") {
      for (const id of event.ids) {
        if (!cursor.steerWithdrawnIds.includes(id)) cursor.steerWithdrawnIds.push(id);
        settleSteer(id, "withdrawn");
      }
      return;
    }
    const rowId = steerRowId(agentMsgId, event.id);
    if (indexOfRow(rowId) === -1) {
      finalizeActiveText();
      const row: ChatMessage = {
        id: rowId,
        // Never empty: `rehydrateRunFoldSnapshot` gives author-less rows the
        // agent's name.
        author: "You",
        role: "human",
        time: now(),
        createdAt: event.createdAt ?? new Date().toISOString(),
        body: event.text,
        steerId: event.id,
        ...(runId ? { runId } : {}),
      };
      // Read before the turn showed anything: the message goes above the
      // still-empty placeholder, which stays the bubble the answer fills.
      const placeholderIdx = cursor.placeholderConsumed ? -1 : indexOfRow(agentMsgId);
      if (placeholderIdx === -1) rows.push(row);
      else rows.splice(placeholderIdx, 0, row);
      touch();
    }
    settleSteer(event.id, "read");
  };

  /** Report the steers a seed (or a snapshot jumped to) already settled. */
  const reportSeededSteers = (): void => {
    for (const row of rows) {
      if (row.steerId) settleSteer(row.steerId, "read");
    }
    for (const id of cursor.steerWithdrawnIds) settleSteer(id, "withdrawn");
  };

  const applyRuntimeError = (message: string): void => {
    if (cursor.activeTextId && cursor.activeTextId !== agentMsgId) {
      finalizeActiveText();
    }
    cursor.activeTextId = null;
    const raw = message || "The agent computer returned an error.";
    const payload = assistantErrorPayloadFromProse(raw) ?? {
      reason: "Something went wrong",
      detail: raw,
    };
    const body = composeAssistantErrorBody(payload);
    if (!cursor.placeholderConsumed) {
      // No prior content this turn — surface the error in the placeholder.
      cursor.placeholderConsumed = true;
      patchRow(agentMsgId, (row) => ({ ...row, body, status: "error" }));
      return;
    }
    // We already produced text or tool cards this turn. Skip a duplicate error
    // bubble when the last failed tool card already shows the same message.
    if (cursor.lastFailedToolRowId) {
      const toolRow = rows.find((row) => row.id === cursor.lastFailedToolRowId);
      const toolError = toolRow?.toolCall?.error;
      if (typeof toolError === "string" && runtimeErrorsAreSimilar(toolError, raw)) {
        return;
      }
    }
    rows.push({
      id: `${agentMsgId}_error_${cursor.lastAppliedSeq}_${rows.length}`,
      author: "system",
      role: "system",
      time: now(),
      body,
      status: "error",
      ...(runId ? { runId } : {}),
    });
    touch();
  };

  const applyRunStatus = ({ status, behind }: MastraStatusEvent): void => {
    if (status === "queued" && !cursor.placeholderConsumed) {
      cursor.queuedPlaceholderActive = true;
      patchRow(agentMsgId, (row) => ({
        ...row,
        // Two waits, two markers: behind this chat's own running reply
        // (the per-thread lock) or behind the box's slot cap.
        body: behind === "thread" ? AGENT_OS_QUEUED_THREAD_RUN_MARKER : AGENT_OS_QUEUED_RUN_MARKER,
        status: "streaming",
      }));
      return;
    }
    if (status === "running" && cursor.queuedPlaceholderActive && !cursor.placeholderConsumed) {
      cursor.queuedPlaceholderActive = false;
      patchRow(agentMsgId, (row) => ({ ...row, body: "", status: "streaming" }));
    }
  };

  const upsertApproval = (approval: {
    approvalId: string;
    runId: string;
    toolCallId: string;
    toolName: string;
    args: unknown;
    decision?: NonNullable<ChatMessage["approval"]>["decision"];
  }): void => {
    finalizeActiveText();
    const approvalMsgId = `${agentMsgId}_approval_${approval.approvalId}`;
    const nextApproval: NonNullable<ChatMessage["approval"]> = {
      approvalId: approval.approvalId,
      runId: approval.runId,
      toolCallId: approval.toolCallId,
      name: approval.toolName,
      input: approval.args,
      decision: approval.decision,
    };
    const existingIdx = rows.findIndex((row) => {
      if (!row.approval) return false;
      if (row.id === approvalMsgId) return true;
      if (approval.approvalId && row.approval.approvalId === approval.approvalId) return true;
      if (approval.toolCallId && row.approval.toolCallId === approval.toolCallId) return true;
      return false;
    });
    if (existingIdx !== -1) {
      const existing = rows[existingIdx];
      rows[existingIdx] = {
        ...existing,
        approval: {
          ...existing.approval,
          ...nextApproval,
          // Preserve a decision an earlier frame already carried: a resolved
          // approval must not regress to "pending" because the replay frame
          // doesn't repeat the decision.
          decision: nextApproval.decision ?? existing.approval?.decision,
        },
      };
      touch();
      return;
    }
    const item = newRow(approvalMsgId, { approval: nextApproval });
    if (!cursor.placeholderConsumed && indexOfRow(agentMsgId) !== -1) {
      cursor.placeholderConsumed = true;
      rows[indexOfRow(agentMsgId)] = item;
    } else {
      cursor.placeholderConsumed = true;
      rows.push(item);
    }
    touch();
  };

  const applyChunk = (chunk: string): void => {
    if (frozenBySeqGap) return;
    for (const rawLine of chunk.split(/\r?\n/)) {
      if (!rawLine.trim()) continue;
      const trimmedLine = rawLine.trimEnd();
      // Heartbeat comments and SSE `event:` name lines carry no payload.
      if (trimmedLine.startsWith(":") || trimmedLine.startsWith("event:")) continue;
      const seq = extractRunEventSeq(trimmedLine);
      if (seq !== null) {
        const expected = (cursor.pendingSeq ?? cursor.lastAppliedSeq) + 1;
        if (strictSeq && seq > expected) {
          if (tolerateGapAt === cursor.lastAppliedSeq) {
            // Second sighting of the same gap after a resume: the event is
            // genuinely absent from the log (a torn write a crashed runtime
            // left behind). Accept it and move on rather than looping.
            tolerateGapAt = null;
          } else {
            // Freeze before this marker: nothing past the hole is applied,
            // so a resume at `lastAppliedSeq` replays the missing event
            // (the runtime re-reads the log, where it is complete by now)
            // and everything swallowed here comes back in order.
            frozenBySeqGap = true;
            return;
          }
        }
        cursor.pendingSeq = Math.max(cursor.pendingSeq ?? 0, seq);
        continue;
      }
      // Any other complete line is the payload of the pending marker — the
      // event is now applied, so the cursor may advance past it.
      if (cursor.pendingSeq !== null) {
        cursor.lastAppliedSeq = Math.max(cursor.lastAppliedSeq, cursor.pendingSeq);
        cursor.pendingSeq = null;
      }
      const lineChunk = `${rawLine}\n`;
      for (const status of extractMastraStatusEvents(lineChunk)) applyRunStatus(status);
      for (const event of extractMastraReasoningEvents(lineChunk)) applyReasoning(event);
      const delta = extractMastraTextDelta(lineChunk);
      if (delta) appendText(delta);
      for (const event of extractMastraToolEvents(lineChunk)) upsertToolCall(event);
      for (const event of extractSteerEvents(lineChunk)) applySteer(event);
      for (const message of extractMastraErrorEvents(lineChunk)) applyRuntimeError(message);
      for (const approval of extractAgentOsApprovals(lineChunk)) {
        if (seenApprovalIds.has(approval.approvalId)) continue;
        seenApprovalIds.add(approval.approvalId);
        upsertApproval(approval);
      }
    }
  };

  const finalize = (): ChatMessage[] => {
    finalizeActiveText();
    const completed = rows.map((row) => {
      // A steered message is the sender's row, not a step of the reply.
      if (row.status === "error" || row.role === "human") return row;
      const reasoning = row.reasoning?.active ? settleReasoning(row.reasoning) : row.reasoning;
      return { ...row, status: "complete" as const, reasoning };
    });
    rows = healStaleRunningToolCalls(completed).filter((row) => {
      // Drop the empty reconnect shell when the run produced nothing that
      // targeted this bubble (every event updated rows elsewhere, or the run
      // was already over when we attached).
      if (row.id !== agentMsgId) return true;
      if (row.toolCall || row.approval) return true;
      if ((row.body ?? "").trim().length > 0) return true;
      return !agentMsgId.startsWith("agent_reconnect_");
    });
    touch();
    return rows;
  };

  const reseed = (snapshot: RunFoldSnapshot): boolean => {
    if (!runId) return false;
    if (snapshot.cursor.lastAppliedSeq <= cursor.lastAppliedSeq) return false;
    const from = snapshotBubbleId(runId);
    const rekey = (id: string): string => {
      if (id === from) return agentMsgId;
      return id.startsWith(`${from}_`) ? `${agentMsgId}${id.slice(from.length)}` : id;
    };
    const shown = new Map(rows.map((row) => [row.id, row]));
    // A tool that finished while the viewer was away never reached this
    // fold as a `result` frame, so `onToolSettled` never fired and the
    // panels it changed (files, agents) would stay stale. Fire for those
    // now — but not for calls this view already showed as finished.
    const alreadySettled = new Set(settledToolCallIds);
    for (const row of rows) {
      if (row.toolCall?.status === "ok") alreadySettled.add(row.toolCall.toolCallId);
    }
    rows = snapshot.rows.map((row) => {
      const id = rekey(row.id);
      const before = shown.get(id);
      return {
        ...row,
        id,
        ...(before ? { time: before.time, createdAt: before.createdAt } : {}),
        ...(row.runId ? {} : { runId }),
      };
    });
    Object.assign(cursor, emptyRunFoldCursor(), snapshot.cursor, {
      pendingSeq: null,
      activeTextId: snapshot.cursor.activeTextId && rekey(snapshot.cursor.activeTextId),
      lastFailedToolRowId:
        snapshot.cursor.lastFailedToolRowId && rekey(snapshot.cursor.lastFailedToolRowId),
      toolNames: { ...cursor.toolNames, ...snapshot.cursor.toolNames },
      steerWithdrawnIds: Array.from(
        new Set([...cursor.steerWithdrawnIds, ...(snapshot.cursor.steerWithdrawnIds ?? [])]),
      ),
    });
    for (const approvalId of snapshot.cursor.approvalIds) seenApprovalIds.add(approvalId);
    frozenBySeqGap = false;
    tolerateGapAt = null;
    touch();
    // Steers settled while the viewer was away never reached this fold as
    // frames either.
    reportSeededSteers();
    for (const row of rows) {
      const call = row.toolCall;
      if (call?.status !== "ok" || alreadySettled.has(call.toolCallId)) continue;
      settledToolCallIds.add(call.toolCallId);
      const name = cursor.toolNames[call.toolCallId] ?? call.name;
      if (name) input.onToolSettled?.(name, call.toolCallId);
    }
    return true;
  };

  cursor.steerWithdrawnIds = [...cursor.steerWithdrawnIds];
  if (input.seed) reportSeededSteers();

  return {
    applyChunk,
    rows: () => rows,
    snapshot: () => ({
      rows: rows.slice(),
      cursor: {
        ...cursor,
        toolNames: { ...cursor.toolNames },
        approvalIds: [...seenApprovalIds],
        steerWithdrawnIds: [...cursor.steerWithdrawnIds],
      },
    }),
    lastAppliedSeq: () => cursor.lastAppliedSeq,
    takeChanged: () => {
      const was = changed;
      changed = false;
      return was;
    },
    finalize,
    hasSeqGap: () => frozenBySeqGap,
    resumeAfterSeqGap: (options?: { tolerate?: boolean }) => {
      frozenBySeqGap = false;
      tolerateGapAt = options?.tolerate ? cursor.lastAppliedSeq : null;
    },
    reseed,
  };
}

/**
 * Re-stamp a server-rendered snapshot with this client's display strings.
 *
 * The snapshot route folds with empty `agentName`/`time` on purpose: the agent
 * display name is a property of the conversation the caller is rendering, and
 * a time formatted on the server would carry the server's locale and time zone
 * (UTC in production). Rows the fold authored as "system" keep that author.
 */
export function rehydrateRunFoldSnapshot(
  snapshot: RunFoldSnapshot,
  display: { agentName: string; time: string },
): RunFoldSnapshot {
  const now = Date.now();
  return {
    ...snapshot,
    rows: snapshot.rows.map((row) => ({
      ...row,
      author: row.author ? row.author : display.agentName,
      time: row.time ? row.time : display.time,
      // A thinking window still open when the snapshot was taken carries a
      // `startedAt` from the SERVER's clock, and the browser settles it against
      // its own — skew would show up as a nonsense "Thought for Ns". Re-base to
      // the local clock; already-accumulated time is preserved in durationMs.
      ...(row.reasoning?.active
        ? { reasoning: { ...row.reasoning, startedAt: now } }
        : {}),
    })),
  };
}

/**
 * Splice a fold's region into a conversation. Every row the fold owns is
 * replaced as one block, anchored where the region already sat (or appended
 * when this is its first commit). This is the ordering guarantee: nothing can
 * interleave, reorder, or partially drop rows inside a live turn.
 */
export function commitRunFoldRegion(
  messages: ChatMessage[],
  agentMsgId: string,
  regionRows: ChatMessage[],
): ChatMessage[] {
  const prefix = `${agentMsgId}_`;
  const belongs = (row: ChatMessage): boolean =>
    row.id === agentMsgId || row.id.startsWith(prefix);
  let anchor = -1;
  const before: ChatMessage[] = [];
  const after: ChatMessage[] = [];
  for (const row of messages) {
    if (belongs(row)) {
      if (anchor === -1) anchor = before.length;
      continue;
    }
    if (anchor === -1) before.push(row);
    else after.push(row);
  }
  const region = withSteerSender(regionRows, anchor === -1 ? messages : before);
  if (anchor === -1) return [...messages, ...region];
  return [...before, ...region, ...after];
}

/**
 * A steered message was written by whoever started the turn (nobody else may
 * steer it), and the fold knows neither. Give its row the sender of the
 * message the turn began with: the last user message above the region that
 * started a turn of its own.
 */
function withSteerSender(regionRows: ChatMessage[], above: ChatMessage[]): ChatMessage[] {
  if (!regionRows.some((row) => row.steerId)) return regionRows;
  let starter: ChatMessage | null = null;
  for (let i = above.length - 1; i >= 0; i -= 1) {
    if (above[i].role === "human" && !above[i].steerId) {
      starter = above[i];
      break;
    }
  }
  if (!starter) return regionRows;
  const { senderUserId, senderLabel, senderAvatarUrl, senderIsOwner } = starter;
  return regionRows.map((row) =>
    row.steerId ? { ...row, senderUserId, senderLabel, senderAvatarUrl, senderIsOwner } : row,
  );
}
