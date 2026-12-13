import { nowTime } from "@/components/chat/message-transforms";
import { sleepUntilWake } from "@/lib/browser/connection-wake";
import { rehydrateRunFoldSnapshot, type RunFoldSnapshot } from "@/lib/chat/run-fold";
import { RUN_CATCH_UP_ATTEMPTS, type RunCatchUp } from "@/lib/chat/run-stream-reconnect";

/**
 * Fetch the server-rendered catch-up for a run already in flight.
 *
 * This is what makes rejoining a thread cheap. The alternative — opening the
 * stream at `?after=0` — re-emits the run's whole event log and re-animates
 * every delta the turn ever produced, while hydration concurrently rewrites
 * the same rows. Here the control plane folds the log once and hands back
 * finished rows plus the cursor to resume at, so the client paints the turn in
 * a single commit and streams only what happened after.
 *
 * The same catch-up serves a dropped connection coming back (the `catchUp`
 * of `createRunStreamReconnect`): the turn jumps to the reply as it stands
 * instead of replaying what was missed.
 *
 * Best-effort: a null result just means falling back to a replay, which still
 * renders correctly.
 */
export async function fetchRunSnapshot(input: {
  apiFetch: (path: string, init?: RequestInit) => Promise<Response>;
  runId: string;
  agentName: string;
  signal: AbortSignal;
}): Promise<RunCatchUp | null> {
  try {
    const res = await input.apiFetch(
      `/api/chat/runs/${encodeURIComponent(input.runId)}/snapshot`,
      { cache: "no-store", signal: input.signal },
    );
    if (!res.ok) return null;
    const body = (await res.json()) as {
      snapshot?: RunFoldSnapshot;
      status?: string | null;
    };
    if (!body.snapshot || !Array.isArray(body.snapshot.rows)) return null;
    return {
      // Display strings are the client's: the agent's name as this
      // conversation shows it, and a time in the viewer's own zone.
      seed: rehydrateRunFoldSnapshot(body.snapshot, {
        agentName: input.agentName,
        time: nowTime(),
      }),
      // The resume cursor has exactly one home: the snapshot's own cursor.
      lastSeq: body.snapshot.cursor?.lastAppliedSeq ?? 0,
      status: typeof body.status === "string" ? body.status : null,
    };
  } catch {
    return null;
  }
}

/**
 * `fetchRunSnapshot` for a rejoin, tried up to `RUN_CATCH_UP_ATTEMPTS` times
 * with a short backoff (a wake retries at once). The view keeps showing the
 * reply as it was meanwhile; giving up at the first failure would replay the
 * whole turn instead (a runtime answering 502 through a redeploy, a run row
 * a moment ahead of its runtime run).
 */
export async function fetchRunSnapshotWithRetry(
  input: Parameters<typeof fetchRunSnapshot>[0],
  wait: (ms: number, signal: AbortSignal) => Promise<void> = sleepUntilWake,
): Promise<RunCatchUp | null> {
  let delayMs = 750;
  for (let attempt = 1; ; attempt += 1) {
    const snapshot = await fetchRunSnapshot(input);
    if (snapshot || input.signal.aborted || attempt >= RUN_CATCH_UP_ATTEMPTS) return snapshot;
    await wait(delayMs, input.signal);
    delayMs *= 2;
  }
}
