import type { ChatMessage } from "@/components/shell/types";

/**
 * Where the in-flight turn goes in a hydrated transcript, and which committed
 * rows it replaces.
 *
 * Two separate questions, and conflating them caused a bug worth remembering:
 *
 * 1. **Placement.** The live turn always renders LAST. It is the newest thing
 *    happening, and a chat reads newest-at-the-bottom — including when the
 *    user sent a follow-up while the run was still going. Anchoring the live
 *    region to the message its run answers (hoisting it above a newer user
 *    message) reads as the stream running backwards.
 * 2. **Replacement.** Mastra may have committed a PARTIAL copy of the
 *    in-flight turn to memory. Rendering that copy *and* the fold's complete
 *    one duplicates the answer, so the committed copy is dropped — but only
 *    when we know exactly which rows it is.
 *
 * The anchor exists solely for (2). It is the user message the active run is
 * answering; the turn's committed rows are the span from it to the next user
 * message. When there is no anchor we drop NOTHING, deliberately: the cost of
 * a missing anchor is a transient duplicate that resolves on the next load,
 * while the cost of guessing wrong is deleting a completed turn the user can
 * never get back. Bias accordingly.
 */
export function composeHydratedTranscript(input: {
  /** Committed transcript from Mastra memory, in storage order. */
  committed: ChatMessage[];
  /** Rows owned by the run fold for the active turn, in emission order. */
  liveRegion: ChatMessage[];
  /**
   * Local rows that are not part of the active turn — optimistic user bubbles
   * whose commit hasn't landed yet, local-only error cards.
   */
  localTail: ChatMessage[];
  /**
   * Id of the committed user message the active run is answering, or null when
   * it could not be identified — including the common case where the run row
   * exists but Mastra has not committed its user message yet.
   */
  activeTurnAnchorId: string | null;
  hasActiveRun: boolean;
}): ChatMessage[] {
  const { committed, liveRegion, localTail, activeTurnAnchorId, hasActiveRun } = input;
  const kept =
    hasActiveRun && activeTurnAnchorId
      ? withoutActiveTurnRows(committed, activeTurnAnchorId)
      : committed;
  // Optimistic user bubbles sit between the committed history and the live
  // answer: the user said it after everything committed, and the agent is
  // answering it now.
  return [...kept, ...localTail, ...liveRegion];
}

/**
 * Drop the committed rows of the turn anchored at `anchorId` — the rows
 * between it and the next user message that starts a turn. A message steered
 * into the turn (`steerId`) is one of its rows, not the start of the next:
 * the fold draws it too, with everything the agent said after it. An anchor
 * that isn't in the transcript (an older page, a message not yet committed)
 * drops nothing.
 */
function withoutActiveTurnRows(
  committed: ChatMessage[],
  anchorId: string,
): ChatMessage[] {
  const anchorIdx = committed.findIndex((message) => message.id === anchorId);
  if (anchorIdx === -1) return committed;
  let nextUserIdx = committed.length;
  for (let i = anchorIdx + 1; i < committed.length; i += 1) {
    if (committed[i].role === "human" && !committed[i].steerId) {
      nextUserIdx = i;
      break;
    }
  }
  if (nextUserIdx === anchorIdx + 1) return committed;
  return [...committed.slice(0, anchorIdx + 1), ...committed.slice(nextUserIdx)];
}

/**
 * Correlate the active run to the user message it is answering.
 *
 * Runs and messages live in different stores with different clocks, so this is
 * a timestamp correlation — but a **one-to-one assignment across every
 * run in the thread**, not an independent nearest-match for the one run we
 * care about. That distinction is the whole point:
 *
 * A run row is inserted when the request arrives, and Mastra commits the user
 * message a beat later — so there is a window where the newest run exists and
 * its message does not. Matching that run on its own would find the PREVIOUS
 * user message (comfortably inside any sane tolerance) and report it as the
 * anchor, and the caller would then delete the previous, completed turn as if
 * it were the in-flight one. Assigning one-to-one makes the older message get
 * claimed by the older run it actually belongs to, leaving the new run
 * correctly unmatched until its own message lands.
 *
 * Include task runs in the pool: their kickoff is stored as a user message
 * and must claim its own run instead of stealing a later chat run.
 * Returns null when the active run has no message of its own yet, is absent
 * from the supplied pool, or sits beyond the tolerance.
 */
export function matchActiveRunAnchor(
  userMessages: Array<{ id: string; created_at: string }>,
  runs: Array<{ id: string; created_at: string }>,
  activeRunId: string,
  toleranceMs = 10 * 60 * 1000,
): string | null {
  const claimedRunIds = new Set<string>();
  for (const message of userMessages) {
    const messageTime = Date.parse(message.created_at);
    if (!Number.isFinite(messageTime)) continue;
    let bestRunId: string | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const run of runs) {
      if (claimedRunIds.has(run.id)) continue;
      const runTime = Date.parse(run.created_at);
      if (!Number.isFinite(runTime)) continue;
      const distance = Math.abs(messageTime - runTime);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestRunId = run.id;
      }
    }
    if (!bestRunId || bestDistance > toleranceMs) continue;
    claimedRunIds.add(bestRunId);
    if (bestRunId === activeRunId) return message.id;
  }
  return null;
}
