import * as React from "react";

import {
  dedupeConversationMessages,
  nowTime,
} from "@/components/chat/message-transforms";
import { isAgentMutatingTool, notifyAgentSaved } from "@/lib/chat/agent-events";
import {
  isWorkspaceMutatingTool,
  notifyWorkspaceChanged,
} from "@/lib/chat/workspace-events";
import {
  commitRunFoldRegion,
  createRunFold,
  type RunFoldSnapshot,
} from "@/lib/chat/run-fold";
import { pumpRunStream } from "@/lib/chat/run-stream-pump";
import type { RunStreamReconnect } from "@/lib/chat/run-stream-reconnect";
import type { ChatMessage } from "@/components/shell/types";

/**
 * How often the fold's rows are pushed into React state while a stream is
 * live. Commits — not events — are what cost: each one re-runs the transcript
 * → Copilot mapping. Bounding them to a display-ish cadence keeps a burst of
 * a thousand replayed frames at one paint instead of a thousand, and still
 * reads as smooth typing.
 */
const COMMIT_INTERVAL_MS = 33;

export type StreamIntoAgentBubbleOptions = {
  /**
   * Called whenever the SSE connection ends (error, stall, wake on a silent
   * connection, or clean close) while the underlying durable run may still be
   * live. Receives the seq of the last fully-applied run event and why the
   * segment ended; must return a fresh stream to resume (after a drop,
   * usually with the run's snapshot, which the turn jumps to in one commit),
   * or null when the run is over and the turn should finalize. When omitted,
   * stream errors propagate to the caller exactly as before. See
   * `createRunStreamReconnect`.
   */
  reconnect?: RunStreamReconnect;
  /**
   * Tear down and reconnect when no bytes (including heartbeats) arrive for
   * this long. Only meaningful together with `reconnect` — cursor resume makes
   * a spurious teardown harmless.
   */
  stallTimeoutMs?: number;
  /**
   * Server-rendered catch-up for a run that started before this client
   * attached (see `/api/chat/runs/[runId]/snapshot`). The turn is painted from
   * it in one commit and the stream is expected to open at the snapshot's
   * cursor, so nothing is replayed frame by frame.
   */
  seed?: RunFoldSnapshot | null;
  /**
   * The stream replays the run from its first event (a rejoin whose snapshot
   * failed). It is held back until it has arrived and painted in one commit
   * rather than re-typed — see `holdReplay` on `pumpRunStream`.
   */
  holdReplay?: boolean;
  /**
   * Applied to the transcript inside the turn's first commit, before its rows
   * are spliced in. A rejoin without a snapshot retires what the view still
   * shows of the run here, so the old rows stay until the replay replaces
   * them in the same paint.
   */
  beforeFirstCommit?: (messages: ChatMessage[]) => ChatMessage[];
  /** Durable run id, stamped on every row of the turn. */
  runId?: string | null;
};

/**
 * Pumps a run's SSE stream into the assistant turn created by the caller
 * (initial send, or a reconnect to a run already in flight).
 *
 * The turn is owned by a `RunFold`: a single ordered region of rows keyed off
 * `agentMsgId`, spliced into the transcript as one block on every commit.
 * Transport (read, stall and wake detection, resume at the cursor) is
 * `pumpRunStream`; the hook only schedules commits. Ordering, dedupe, and
 * lifecycle live in the fold, so a rejoin renders exactly the sequence the
 * live stream did.
 */
export function useStreamIntoAgentBubble({
  agentNames,
  updateMessages,
  onRunComplete,
  onSteerSettled,
}: {
  agentNames: string[];
  updateMessages: (fn: (messages: ChatMessage[]) => ChatMessage[]) => void;
  /** Called only after a durable run's stream has drained and its rows are final. */
  onRunComplete?: (runId: string) => void;
  /**
   * A message steered into the run was read by the agent, or given back
   * unread (see `onSteerSettled` on `createRunFold`). Reported by every
   * attach path, so the composer hears it however this view joined the run.
   */
  onSteerSettled?: (steerId: string, outcome: "read" | "withdrawn") => void;
}) {
  const agentName = agentNames[0] ?? "Agent";
  return React.useCallback(
    async (
      stream: ReadableStream<Uint8Array>,
      agentMsgId: string,
      signal?: AbortSignal,
      options?: StreamIntoAgentBubbleOptions,
    ): Promise<void> => {
      const fold = createRunFold({
        agentMsgId,
        agentName,
        now: nowTime,
        runId: options?.runId ?? null,
        seed: options?.seed ?? null,
        // Gap-freeze only makes sense with a resume path; without one the
        // fold keeps its lenient historical behavior.
        strictSeq: Boolean(options?.reconnect),
        // A tool that changed an agent or a skill counts as a save made in the
        // app: the roster and the composer's skill list re-read.
        onToolSettled: (toolName) => {
          if (isAgentMutatingTool(toolName)) notifyAgentSaved();
          if (isWorkspaceMutatingTool(toolName)) notifyWorkspaceChanged();
        },
        onSteerSettled,
      });

      let beforeFirstCommit = options?.beforeFirstCommit;
      let commitTimer: ReturnType<typeof setTimeout> | null = null;
      const commitNow = () => {
        if (commitTimer) {
          clearTimeout(commitTimer);
          commitTimer = null;
        }
        // A commit timer can fire AFTER Stop ran: the registered cancel
        // handler patches the region (cancelled body, erred tool cards) and
        // aborts, but a timer armed in the last 33ms still runs first on the
        // macrotask queue. Re-splicing the fold's pre-Stop rows would clobber
        // that patch and leave the turn on a spinner forever.
        if (signal?.aborted) return;
        if (!fold.takeChanged()) return;
        const regionRows = fold.rows().slice();
        const prepare = beforeFirstCommit;
        beforeFirstCommit = undefined;
        updateMessages((messages) =>
          dedupeConversationMessages(
            commitRunFoldRegion(prepare ? prepare(messages) : messages, agentMsgId, regionRows),
          ),
        );
      };
      const scheduleCommit = () => {
        if (commitTimer) return;
        commitTimer = setTimeout(() => {
          commitTimer = null;
          commitNow();
        }, COMMIT_INTERVAL_MS);
      };

      // Paint the server-rendered catch-up before the first byte of the tail.
      if (options?.seed) commitNow();

      await pumpRunStream({
        body: stream,
        fold,
        signal,
        reconnect: options?.reconnect,
        stallTimeoutMs: options?.stallTimeoutMs,
        onLines: scheduleCommit,
        onSegmentEnd: commitNow,
        // Coming back after a drop: the turn jumps to the reply as it stands.
        // Scheduled rather than immediate, so a run that finished while away
        // paints once, already finalized (the pump returns straight after).
        onCatchUp: scheduleCommit,
        holdReplay: options?.holdReplay,
      });
      if (commitTimer) {
        clearTimeout(commitTimer);
        commitTimer = null;
      }
      if (signal?.aborted) return;
      fold.finalize();
      commitNow();
      if (options?.runId) onRunComplete?.(options.runId);
    },
    [agentName, updateMessages, onRunComplete, onSteerSettled],
  );
}
