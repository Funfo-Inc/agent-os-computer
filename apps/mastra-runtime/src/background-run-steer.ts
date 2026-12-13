// Steering a running chat reply (docs/chat-follow-up-steer.md).
//
// A message sent in the web app while the agent is still answering can join
// the running reply instead of waiting for it to end. Core's `sendMessage`
// puts it in the run's queue and the agent loop reads it at its next step
// boundary, after the tool calls in flight return: the same call a Lark DM
// uses (channel-dispatch.ts). The loop then emits a `data-user-message` chunk,
// which lands in the run's event log like any other chunk, so the web app
// draws the message where the agent read it.
//
// What core does not do for a background run is drop a message the loop never
// read. When the run ends with one still queued, core starts a run of its own
// for it, outside the event log, the control plane's run row and Stop: a reply
// nobody is shown and nobody can stop. So every unread steer is withdrawn
// (`cancelQueuedMessages`) before core gets there, and named in the log as
// `data-steer-withdrawn`. The web app sends those as an ordinary next message.
//
// "Before core gets there" has three moments, and the first to arrive wins:
//
//   - the loop's `finish` chunk (nothing is read after it);
//   - the output's own finished promise, registered before core's completion
//     watcher can act on it (a consumer that reads slower than the loop writes
//     would otherwise see `finish` too late);
//   - Stop, before the abort: an aborted run's queue starts a follow-up too.
//
// A steer keeps the running turn's request context: sender, files, workspace
// folder. The control plane therefore only lets the person who started the
// reply steer it, and only with text.

import { chunkTypeFromValue, isRecord, logBackgroundRun } from "./background-runs-util.js";

type Sent = { accepted: Promise<{ action: string }>; signal?: { id?: unknown } };

/** The two core calls a steer needs. Absent on a core older than 1.72. */
export type SteerAgent = {
  sendMessage?: (
    message: { contents: string; id: string },
    target: {
      resourceId: string;
      threadId: string;
      ifActive: { behavior: "deliver" };
      ifIdle: { behavior: "discard" };
    },
  ) => Sent;
  cancelQueuedMessages?: (target: {
    resourceId: string;
    threadId: string;
    signalIds: string[];
  }) => { cancelledSignalIds?: string[] } | undefined;
};

type RunSteering = {
  agent: SteerAgent;
  resourceId: string;
  threadId: string;
  /** False once the loop can no longer read a new message. */
  open: boolean;
  /** Accepted by core, not yet seen read in the stream. */
  pending: Set<string>;
  /** Every steer withdrawn unread. */
  withdrawn: Set<string>;
  /** The withdrawn ones not yet written to the run's log. */
  unreported: string[];
  /** Neither read nor withdrawn when steering closed: read chunks still on their way, or lost. */
  unsettled: Set<string>;
};

const steering = new Map<string, RunSteering>();

export type SteerResult =
  | { delivered: true; signalId: string }
  | { delivered: false; reason: "not_running" | "unsupported" | "run_ended" };

/** The run's stream has started: it can take a steer from now on. */
export function openRunSteering(
  runId: string,
  agent: SteerAgent,
  memory: { resourceId: string | null; threadId: string | null },
): void {
  if (!memory.resourceId || !memory.threadId) return;
  steering.set(runId, {
    agent,
    resourceId: memory.resourceId,
    threadId: memory.threadId,
    open: true,
    pending: new Set(),
    withdrawn: new Set(),
    unreported: [],
    unsettled: new Set(),
  });
}

/**
 * Hand a message to the running reply. `delivered: true` means core queued it
 * for the loop; whether the loop read it is told by the stream
 * (`data-user-message`) or by `data-steer-withdrawn`.
 */
export async function steerRun(
  runId: string,
  message: { id: string; content: string },
): Promise<SteerResult> {
  const entry = steering.get(runId);
  if (!entry || !entry.open) return { delivered: false, reason: "not_running" };
  const { agent } = entry;
  if (typeof agent.sendMessage !== "function" || typeof agent.cancelQueuedMessages !== "function") {
    return { delivered: false, reason: "unsupported" };
  }
  // Listed before the call, with no await in between: `closeRunSteering` is
  // synchronous too, so it either ran first (and we returned above) or it
  // finds this id and withdraws it.
  entry.pending.add(message.id);
  let sent: Sent;
  try {
    sent = agent.sendMessage.call(
      agent,
      { contents: message.content, id: message.id },
      {
        resourceId: entry.resourceId,
        threadId: entry.threadId,
        ifActive: { behavior: "deliver" },
        // Never wake a run from here: a reply started this way has no event
        // log. The web app sends the message the ordinary way instead.
        ifIdle: { behavior: "discard" },
      },
    );
  } catch (err) {
    entry.pending.delete(message.id);
    throw err;
  }
  const accepted = await sent.accepted;
  if (accepted.action !== "deliver") {
    entry.pending.delete(message.id);
    return { delivered: false, reason: "not_running" };
  }
  // Steering closed while core answered: the message is already withdrawn.
  if (entry.withdrawn.has(message.id)) return { delivered: false, reason: "run_ended" };
  return { delivered: true, signalId: message.id };
}

/** A chunk of the run's stream: a `data-user-message` is a steer the loop read. */
export function noteSteerRead(runId: string, chunk: unknown): void {
  const entry = steering.get(runId);
  if (!entry || chunkTypeFromValue(chunk) !== "data-user-message") return;
  const id = steeredMessageId(chunk);
  if (!id) return;
  entry.pending.delete(id);
  entry.unsettled.delete(id);
}

function steeredMessageId(chunk: unknown): string | null {
  if (!isRecord(chunk)) return null;
  const carrier = isRecord(chunk.data) ? chunk.data : isRecord(chunk.payload) ? chunk.payload : null;
  const data = carrier && isRecord(carrier.data) ? carrier.data : carrier;
  return data && typeof data.id === "string" && data.id ? data.id : null;
}

/**
 * The loop reads nothing more: stop taking steers and withdraw the unread
 * ones from core's queue. Synchronous, so it can run inside a promise reaction
 * ahead of core's own. Safe to call again.
 */
export function closeRunSteering(runId: string): void {
  const entry = steering.get(runId);
  if (!entry || !entry.open) return;
  entry.open = false;
  if (entry.pending.size === 0) return;
  const ids = [...entry.pending];
  entry.pending.clear();
  let cancelled: string[] = [];
  try {
    cancelled =
      entry.agent.cancelQueuedMessages?.call(entry.agent, {
        resourceId: entry.resourceId,
        threadId: entry.threadId,
        signalIds: ids,
      })?.cancelledSignalIds ?? [];
  } catch (err) {
    logBackgroundRun("warn", "steer withdraw failed", {
      runId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
  for (const id of ids) {
    // Not in the queue any more: the loop took it and its chunk is still on
    // its way through the stream, or core already started a run for it.
    if (cancelled.includes(id)) {
      entry.withdrawn.add(id);
      entry.unreported.push(id);
    } else {
      entry.unsettled.add(id);
    }
  }
}

/** Steers withdrawn since the last call, to write into the run's log. */
export function takeWithdrawnSteers(runId: string): string[] {
  const entry = steering.get(runId);
  if (!entry || entry.unreported.length === 0) return [];
  return entry.unreported.splice(0, entry.unreported.length);
}

/** The chunk that names withdrawn steers in the run's event log. */
export function steerWithdrawnChunk(ids: string[]): { type: "data-steer-withdrawn"; data: { ids: string[] } } {
  return { type: "data-steer-withdrawn", data: { ids } };
}

/**
 * The run is over. Returns the steers that were neither read in the stream nor
 * withdrawn: core answered them in a run of its own, which nothing here shows.
 */
export function endRunSteering(runId: string): string[] {
  const entry = steering.get(runId);
  if (!entry) return [];
  steering.delete(runId);
  return [...entry.unsettled];
}

/** Test hook. */
export function __clearRunSteering(): void {
  steering.clear();
}
