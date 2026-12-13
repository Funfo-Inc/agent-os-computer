import { commitRunFoldRegion, rehydrateRunFoldSnapshot, type RunFoldSnapshot } from "@/lib/chat/run-fold";
import type { ChatMessage } from "@/components/shell/types";

/**
 * Whether a row is this view's leftover of the run being rejoined: rows a
 * previous attach or send painted (they carry the run's id, or the turn's
 * placeholder id), a streaming shell of an earlier rejoin, or the
 * mount-time "thinking" placeholder shown while the run was looked up.
 */
export function isStaleRunRow(
  row: ChatMessage,
  input: { runId: string; agentMsgId: string; sessionId: string },
): boolean {
  return (
    row.runId === input.runId ||
    row.id === input.agentMsgId ||
    row.id.startsWith(`${input.agentMsgId}_`) ||
    row.id === `reconnect_pending_${input.sessionId}` ||
    (row.status === "streaming" && row.role === "agent" && row.id.startsWith("agent_reconnect_"))
  );
}

/**
 * Swap a rejoined run's catch-up into the transcript in ONE step.
 *
 * Coming back to a thread mid-reply, the view still shows the reply as you
 * left it. Clearing that before the catch-up arrived blanked the turn back to
 * your own message for the length of two requests (and, when the catch-up
 * failed, replayed the reply from its first word). Instead the old rows stay
 * until this runs — the moment the server's snapshot is in hand — and give
 * way to it here, so the reply only ever moves forward.
 *
 * Without a snapshot there is nothing to swap in yet: the turn becomes an
 * empty placeholder for the stream's full replay to fill, as before.
 */
export function swapInRunCatchUp(
  messages: ChatMessage[],
  input: {
    runId: string;
    agentMsgId: string;
    sessionId: string;
    agentName: string;
    /** The server-rendered rows of the run so far; null when the snapshot failed. */
    seedRows: ChatMessage[] | null;
    time: string;
  },
): ChatMessage[] {
  const kept = messages.filter((row) => !isStaleRunRow(row, input));
  const placeholder: ChatMessage = {
    id: input.agentMsgId,
    author: input.agentName,
    role: "agent",
    time: input.time,
    body: "",
    status: "streaming",
    runId: input.runId,
  };
  const withPlaceholder = [...kept, placeholder];
  if (!input.seedRows) return withPlaceholder;
  return commitRunFoldRegion(withPlaceholder, input.agentMsgId, input.seedRows);
}

/**
 * The in-flight turn's rows for a transcript load, from the server's fold
 * (`activeRun.snapshot`) — but only when this view has none of its own for
 * that run. A page load or a freshly opened thread then shows the reply so
 * far in its first paint; a view already following the run keeps its own,
 * live rows. The attach that follows swaps its fresher catch-up in for these
 * (`swapInRunCatchUp`).
 */
export function pageLoadSeedRows(input: {
  activeRun: { id?: string | null; snapshot?: RunFoldSnapshot | null } | null;
  localLiveRegion: ChatMessage[];
  agentName: string;
  time: string;
}): ChatMessage[] {
  const runId = input.activeRun?.id;
  const snapshot = input.activeRun?.snapshot;
  if (!runId || !snapshot || !Array.isArray(snapshot.rows)) return [];
  if (input.localLiveRegion.some((row) => row.runId === runId)) return [];
  return rehydrateRunFoldSnapshot(snapshot, { agentName: input.agentName, time: input.time }).rows;
}
