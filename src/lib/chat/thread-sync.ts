import type { ChatConversation } from "@/components/shell/types";

export type ThreadRun = { id: string; status: string; can_cancel?: boolean };

export function shouldSyncSharedThread(
  conversation: Pick<ChatConversation, "persisted" | "isOwner" | "isShared" | "channelPlatform">,
): boolean {
  return Boolean(
    conversation.persisted &&
    !conversation.channelPlatform &&
    (conversation.isOwner === false || conversation.isShared),
  );
}

/**
 * Every saved thread re-checks its activity on a wake (sleep, back to the
 * tab, network back) — including one only its owner sees, who may have sent
 * from another device meanwhile. Only shared threads also poll on a timer.
 */
export function shouldSyncThreadOnWake(
  conversation: Pick<ChatConversation, "persisted" | "channelPlatform">,
): boolean {
  return Boolean(conversation.persisted && !conversation.channelPlatform);
}

/** How often a thread is checked while it needs a quick eye. */
export const THREAD_ACTIVE_POLL_MS = 4_000;

/**
 * The safety net while the thread's live topic carries its changes: a
 * broadcast is best-effort, and a missed one heals within this.
 */
export const THREAD_LIVE_SAFETY_POLL_MS = 30_000;

/**
 * When to check a thread's activity next — or null to wait for a broadcast
 * or a wake.
 *
 * Broadcasts mark a run's start and end; they don't promise the viewer could
 * attach at that instant (a run row exists a moment before its runtime run
 * does). So a run that's going but not yet streaming in this tab keeps the
 * quick check until it is. Otherwise a live topic means only the safety net.
 * Without one, shared threads poll as they always have, and a thread only
 * its owner sees waits for a wake.
 */
export function nextThreadPollMs(input: {
  shared: boolean;
  /** The live topic is joined, and not just after a wake that may have killed its socket. */
  live: boolean;
  /** The last check saw a run going that this tab isn't streaming. */
  awaitingAttach: boolean;
}): number | null {
  if (input.awaitingAttach) return THREAD_ACTIVE_POLL_MS;
  if (input.live) return THREAD_LIVE_SAFETY_POLL_MS;
  return input.shared ? THREAD_ACTIVE_POLL_MS : null;
}

/**
 * Poll activity even while streaming: another member can submit a follow-up.
 *
 * A poll asked for while one is in flight runs once more when it finishes,
 * never in parallel and never dropped: a live-topic broadcast landing
 * mid-request may describe a change that request already missed.
 */
export function createThreadSync(input: {
  fetchActivity: () => Promise<{ runs?: ThreadRun[]; revision?: string | null } | null>;
  isStreaming: () => boolean;
  /** This tab is receiving this run, or has already drained its stream. */
  hasLocalRun?: (runId: string) => boolean;
  rehydrate: () => void;
  attach: (run: ThreadRun) => Promise<void>;
  /**
   * The transcript was loaded just now: a first check within this many ms
   * records the revision instead of reloading the transcript again. A run
   * that changed in between is still caught — attaching to it rehydrates.
   */
  freshForMs?: number;
}) {
  const createdAt = Date.now();
  let stopped = false;
  let polling = false;
  let again = false;
  let attaching = false;
  let revision: string | null | undefined;
  let skippedLocalRunId: string | null = null;
  const pollOnce = async () => {
    const activity = await input.fetchActivity();
    if (stopped || !activity) return;
    // Include the latest TERMINAL run in the revision. A short reply can
    // start and finish between polls, never entering this tab's active list.
    if (
      activity.revision !== undefined &&
      (activity.revision !== revision ||
        (skippedLocalRunId !== null && !input.hasLocalRun?.(skippedLocalRunId)))
    ) {
      const seeding =
        revision === undefined &&
        input.freshForMs !== undefined &&
        Date.now() - createdAt < input.freshForMs;
      revision = activity.revision;
      // The revision wire format is <run id>:<status>:<updated_at>. Status
      // broadcasts can beat the last SSE frames to this tab; reloading that
      // same run paints its saved reply over the fold that still owns it.
      // Remember the revision, but let the stream finish its own turn. A
      // different run (another member/device) still needs history immediately.
      const revisionRunId = activity.revision?.split(":", 1)[0];
      const local = revisionRunId && input.hasLocalRun?.(revisionRunId);
      // If that stream fails or is stopped before draining, revisit even an
      // unchanged revision on the next check so history can recover its tail.
      skippedLocalRunId = local ? revisionRunId : null;
      if (!seeding && !local) input.rehydrate();
    }
    const run = activity.runs?.[0];
    // Recheck after the request: a local send may have started meanwhile.
    if (!run || attaching || input.isStreaming() || input.hasLocalRun?.(run.id)) return;
    attaching = true;
    void input.attach(run).catch(() => undefined).finally(() => {
      attaching = false;
    });
  };
  const poll = async (): Promise<void> => {
    if (stopped) return;
    if (polling) {
      again = true;
      return;
    }
    polling = true;
    try {
      await pollOnce();
    } finally {
      polling = false;
      // Even after a failed request: the change it was asked about is real.
      if (again && !stopped) {
        again = false;
        void poll().catch(() => undefined);
      }
    }
  };
  return {
    stop() { stopped = true; },
    poll,
  };
}
