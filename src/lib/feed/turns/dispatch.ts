import type { TurnDelivery, TurnSnapshot } from "./types";

/**
 * The group turn dispatcher (docs/plans/robust-group-chat.md, "Turn
 * lifecycle"): deliver claimed turns to their agent computers, and probe the
 * ones whose lease ran out. Pure orchestration over injected calls, so the
 * decisions are testable without a database or an agent computer; `run.ts`
 * wires the real ones.
 *
 * Every outcome lands in Postgres before this returns: a delivery is either
 * marked delivered or marked failed (which backs off, or fails the turn
 * visibly), and a probed turn is either extended or redelivered. A dispatcher
 * that dies mid-pass leaves claims that expire, and the next pass picks the
 * turns up again.
 */

export type DeliveryResult =
  | { ok: true }
  | { ok: false; error: string; retryable: boolean };

export type DispatchDeps = {
  claim: () => Promise<TurnDelivery[]>;
  deliver: (delivery: TurnDelivery) => Promise<DeliveryResult>;
  markDelivered: (turnId: string, messageIds: string[]) => Promise<unknown>;
  markFailed: (delivery: TurnDelivery, failure: { error: string; retryable: boolean }) => Promise<unknown>;
  /** A start whose every message was deleted before delivery: nothing to answer. */
  cancel: (turnId: string) => Promise<unknown>;
  log?: (message: string, detail?: unknown) => void;
};

export type DispatchSummary = { claimed: number; delivered: number; failed: number; empty: number };

export async function dispatchTurns(deps: DispatchDeps): Promise<DispatchSummary> {
  const deliveries = await deps.claim();
  const summary: DispatchSummary = { claimed: deliveries.length, delivered: 0, failed: 0, empty: 0 };
  await Promise.all(
    deliveries.map(async (delivery) => {
      const turnId = delivery.turn.id;
      try {
        if (delivery.inputs.length === 0) {
          if (delivery.turn.status === "ready") await deps.cancel(turnId);
          else await deps.markDelivered(turnId, []);
          summary.empty += 1;
          return;
        }
        const result = await deps.deliver(delivery);
        if (result.ok) {
          await deps.markDelivered(turnId, delivery.inputs.map((message) => message.id));
          summary.delivered += 1;
        } else {
          await deps.markFailed(delivery, { error: result.error, retryable: result.retryable });
          summary.failed += 1;
        }
      } catch (error) {
        // The claim expires and the next pass retries; nothing is lost.
        deps.log?.(`[feed turns] dispatch of turn ${turnId} failed`, error);
        summary.failed += 1;
      }
    }),
  );
  return summary;
}

/**
 * What the agent computer says about a turn whose lease ran out. `ended`: it
 * finished the turn there but its complete call never got through, so the
 * turn is closed with that outcome instead of being run again.
 */
export type ProbeResult =
  | "alive"
  | "gone"
  | { ended: "done" | "failed" | "stopped"; error: string | null };

export type LeaseDeps = {
  claimExpired: () => Promise<TurnSnapshot[]>;
  /** Anything but a clear "still running" counts as gone: redelivery is safe, a stuck card is not. */
  probe: (turn: TurnSnapshot) => Promise<ProbeResult>;
  extend: (turnId: string) => Promise<unknown>;
  redeliver: (turn: TurnSnapshot) => Promise<unknown>;
  complete: (turn: TurnSnapshot, ended: { ended: "done" | "failed" | "stopped"; error: string | null }) => Promise<unknown>;
  log?: (message: string, detail?: unknown) => void;
};

export type LeaseSummary = { probed: number; alive: number; redelivered: number; completed: number; failed: number };

export async function sweepExpiredTurns(deps: LeaseDeps): Promise<LeaseSummary> {
  const turns = await deps.claimExpired();
  const summary: LeaseSummary = { probed: turns.length, alive: 0, redelivered: 0, completed: 0, failed: 0 };
  await Promise.all(
    turns.map(async (turn) => {
      try {
        const probed = await deps.probe(turn);
        if (probed === "alive") {
          await deps.extend(turn.id);
          summary.alive += 1;
        } else if (probed !== "gone") {
          await deps.complete(turn, probed);
          summary.completed += 1;
        } else {
          await deps.redeliver(turn);
          summary.redelivered += 1;
        }
      } catch (error) {
        deps.log?.(`[feed turns] lease sweep of turn ${turn.id} failed`, error);
        summary.failed += 1;
      }
    }),
  );
  return summary;
}
