"use client";

import * as React from "react";

import { nowTime } from "@/components/chat/message-transforms";
import { fetchRunSnapshot } from "@/components/chat/run-snapshot";
import { extractMastraStatusEvents } from "@/components/chat/stream-parsers";
import type { ChatMessage } from "@/components/shell/types";
import type { LiveRunOutcome } from "@/lib/chat/dock-transcript";
import { createRunFold, type RunFoldSnapshot } from "@/lib/chat/run-fold";
import { pumpRunStream } from "@/lib/chat/run-stream-pump";
import { createRunStreamReconnect } from "@/lib/chat/run-stream-reconnect";

/** The stream's run statuses that end it, as the card reads them. */
const ENDED: Record<string, LiveRunOutcome> = {
  succeeded: "done",
  cancelled: "stopped",
  failed: "failed",
  timeout: "failed",
};

/** Painting every text delta would re-render the dock per token. */
const COMMIT_MS = 150;

/** Same watchdog as the chat thread: two missed runtime pings plus margin. */
const STALL_TIMEOUT_MS = 45_000;

export type DockLiveRun = {
  threadId: string;
  runId: string;
  askedText: string;
  startedAt: number;
  rows: ChatMessage[];
  outcome: LiveRunOutcome;
  /** False once its stream has closed, whatever the reason. */
  following: boolean;
  /** When the stream closed: the card stands until a transcript fetched after it. */
  endedAt: number | null;
};

type FollowInput = {
  threadId: string;
  runId: string;
  askedText: string;
  startedAt: number;
  signal: AbortSignal;
};

/**
 * One chat run folded into the dock's live card as its stream arrives — the
 * same fold the chat page renders from (`createRunFold`), read for steps and
 * text instead of tool rows. `follow` takes a stream the dock already holds
 * (its own send); `attach` joins a run already going (a reload), from the
 * server's snapshot and then the rest of the stream, once per run.
 */
export function useDockLiveRun({
  apiFetch,
  agentName,
}: {
  apiFetch: (path: string, init?: RequestInit) => Promise<Response>;
  agentName: string;
}) {
  const [live, setLive] = React.useState<DockLiveRun | null>(null);
  const attempted = React.useRef(new Set<string>());
  const stopping = React.useRef<string | null>(null);

  const follow = React.useCallback(
    async (input: FollowInput & { body: ReadableStream<Uint8Array>; seed?: RunFoldSnapshot | null }) => {
      const { runId } = input;
      attempted.current.add(runId);
      const fold = createRunFold({
        agentMsgId: `dock:${runId}`,
        agentName,
        now: nowTime,
        runId,
        seed: input.seed ?? null,
        // A gap resumes at the cursor below instead of painting past the hole.
        strictSeq: true,
      });
      const update = (patch: Partial<DockLiveRun>) =>
        setLive((previous) => previous?.runId === runId ? { ...previous, rows: fold.rows().slice(), ...patch } : previous);
      setLive({
        threadId: input.threadId,
        runId,
        askedText: input.askedText,
        startedAt: input.startedAt,
        rows: fold.rows().slice(),
        outcome: "working",
        following: true,
        endedAt: null,
      });

      let ended: LiveRunOutcome | null = null;
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        await pumpRunStream({
          body: input.body,
          fold,
          signal: input.signal,
          // A dropped connection (a Mac asleep, a network change, the proxy's
          // time limit) resumes while the run goes on, instead of leaving the
          // card on its last step until the transcript poll — jumping to the
          // run as it stands rather than replaying what was missed.
          reconnect: createRunStreamReconnect({
            apiFetch,
            sessionId: input.threadId,
            runId,
            signal: input.signal,
            catchUp: (signal) => fetchRunSnapshot({ apiFetch, runId, agentName, signal }),
          }),
          stallTimeoutMs: STALL_TIMEOUT_MS,
          onCatchUp: (catchUp) => {
            // The snapshot folded the run's end too, if it came while away.
            ended = (catchUp.status && ENDED[catchUp.status]) || ended;
            fold.takeChanged();
            update({});
          },
          onLines: (lines) => {
            for (const event of extractMastraStatusEvents(lines)) ended = ENDED[event.status] ?? ended;
            if (fold.takeChanged() && !timer) {
              timer = setTimeout(() => {
                timer = null;
                update({});
              }, COMMIT_MS);
            }
          },
        });
      } catch {
        // Detached: the dock's poll settles the transcript.
      } finally {
        if (timer) clearTimeout(timer);
        if (ended) fold.finalize();
        // A stream that closed without saying how is still "working" as far
        // as anyone knows; the transcript decides once it is fetched again.
        const outcome = ended ?? (stopping.current === runId ? "stopped" : "working");
        update({ outcome, following: false, endedAt: Date.now() });
      }
    },
    [agentName, apiFetch],
  );

  const attach = React.useCallback(
    async (input: FollowInput) => {
      if (attempted.current.has(input.runId)) return;
      attempted.current.add(input.runId);
      const snapshot = await fetchRunSnapshot({ apiFetch, runId: input.runId, agentName, signal: input.signal });
      if (input.signal.aborted) return;
      const res = await apiFetch(
        `/api/chat/runs/${encodeURIComponent(input.runId)}/stream?after=${encodeURIComponent(String(snapshot?.lastSeq ?? 0))}`,
        { cache: "no-store", signal: input.signal },
      ).catch(() => null);
      // No stream: the dock keeps a plain working card until the run ends.
      if (!res?.ok || !res.body) return;
      await follow({ ...input, body: res.body, seed: snapshot?.seed ?? null });
    },
    [agentName, apiFetch, follow],
  );

  const markStopping = React.useCallback((runId: string) => {
    stopping.current = runId;
  }, []);

  return { live, follow, attach, markStopping };
}
