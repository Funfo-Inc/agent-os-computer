/**
 * Who may steer a chat run, and what the answer to a steer looks like.
 *
 * Steering hands a message to the reply that is still running instead of
 * queuing it as the next turn (docs/chat-follow-up-steer.md). The agent reads
 * it at its next step, inside the SAME turn: with that turn's sender, files
 * and workspace folder. So the only person who may steer a reply is the one
 * who started it (`created_by`). Anyone else the thread is shared with, the
 * thread's owner included when a member started the run, would have their
 * words answered as if the starter had written them; their message queues as
 * its own turn instead, where it runs as them.
 *
 * Narrower than stopping (`canCancelChatRun`), which the thread owner may do
 * to anyone's run: stopping a run puts no words in anyone's mouth.
 */
export function canSteerChatRun(
  run: { created_by: string | null; status: string; runtime_run_id: string | null },
  userId: string,
): SteerRefusal | null {
  if (!run.created_by || run.created_by !== userId) return "not_yours";
  if (!run.runtime_run_id) return "not_running";
  if (run.status !== "queued" && run.status !== "running") return "not_running";
  return null;
}

/**
 * Why a steer was not delivered. Never an error to show: every one of these
 * means "send it as the next message instead", which the composer does by
 * queuing it.
 *
 *   - `not_yours`: someone else started the running reply;
 *   - `not_running`: the reply was already over (or not started);
 *   - `run_ended`: it ended while the message was on its way;
 *   - `unsupported`: the agent computer runs a version from before steering.
 */
export type SteerRefusal = "not_yours" | "not_running" | "run_ended" | "unsupported";

export type SteerResponse =
  | { delivered: true; signalId: string }
  | { delivered: false; reason: SteerRefusal };

const REFUSALS: readonly SteerRefusal[] = ["not_yours", "not_running", "run_ended", "unsupported"];

/**
 * Read the agent computer's answer to `POST /admin/background-runs/:id/steer`.
 *
 * A 404 without our JSON body is the route itself missing: an agent computer
 * older than the release that added steering. Anything else unreadable is
 * treated as "not running", because the safe reading of a doubtful answer is
 * the one that makes the composer queue the message, never the one that drops
 * it.
 */
export function readRuntimeSteerAnswer(
  status: number,
  body: unknown,
  signalId: string,
): SteerResponse {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  if (status === 404) {
    return { delivered: false, reason: record?.error === "run not found" ? "not_running" : "unsupported" };
  }
  if (status < 200 || status >= 300 || !record) return { delivered: false, reason: "not_running" };
  if (record.delivered === true) return { delivered: true, signalId };
  const reason = REFUSALS.find((value) => value === record.reason);
  return { delivered: false, reason: reason ?? "not_running" };
}
