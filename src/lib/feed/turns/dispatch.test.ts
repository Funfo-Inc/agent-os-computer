import assert from "node:assert/strict";
import { test } from "node:test";

import { dispatchTurns, sweepExpiredTurns, type DeliveryResult } from "./dispatch";
import type { GroupMessagePayload, TurnDelivery, TurnSnapshot } from "./types";

function turn(overrides: Partial<TurnSnapshot> = {}): TurnSnapshot {
  return {
    id: "turn-1",
    tenant_id: "tenant-1",
    surface: "group",
    conversation_key: "group:group-1",
    project_id: null,
    anchor_kind: null,
    anchor_ref: null,
    ticket_id: null,
    client_conversation_id: null,
    mention_depth: 0,
    channel_id: "group-1",
    agent_id: "agent-1",
    agent_slug: "ada",
    status: "ready",
    trigger_message_id: "message-1",
    after_turn_id: null,
    attempts: 0,
    redeliveries: 0,
    reply_message_id: null,
    last_error: null,
    requested_by: "user-1",
    locale: "en",
    created_at: "2026-10-21T00:00:00Z",
    delivered_at: null,
    first_frame_at: null,
    completed_at: null,
    inputs: [{ message_id: "message-1", delivered_at: null }],
    ...overrides,
  };
}

function message(id: string): GroupMessagePayload {
  return {
    id,
    channel_id: "group-1",
    parent_id: null,
    author_id: "user-1",
    agent_id: null,
    body: "@ada hello",
    status: "complete",
    card: null,
    turn_id: null,
    seq: 1,
    reactions: {},
    resource_refs: [],
    created_at: "2026-10-21T00:00:00Z",
    updated_at: "2026-10-21T00:00:00Z",
  };
}

function delivery(turnOverrides: Partial<TurnSnapshot> = {}, inputs = [message("message-1")]): TurnDelivery {
  return {
    turn: turn(turnOverrides),
    channel: { id: "group-1", slug: "ops", name: "Ops", visibility: "public" },
    conversation: {
      surface: "group",
      key: "group:group-1",
      channel_id: "group-1",
      project_id: null,
      anchor_kind: null,
      anchor_ref: null,
      ticket_id: null,
      client_conversation_id: null,
    },
    inputs,
  };
}

function recorder(results: Record<string, DeliveryResult | Error>) {
  const calls: string[] = [];
  return {
    calls,
    deps: (deliveries: TurnDelivery[]) => ({
      claim: async () => deliveries,
      deliver: async (d: TurnDelivery) => {
        calls.push(`deliver ${d.turn.id}`);
        const result = results[d.turn.id] ?? { ok: true };
        if (result instanceof Error) throw result;
        return result;
      },
      markDelivered: async (turnId: string, ids: string[]) => calls.push(`delivered ${turnId} [${ids.join(",")}]`),
      markFailed: async (d: TurnDelivery, f: { error: string; retryable: boolean }) =>
        calls.push(`failed ${d.turn.id} ${f.retryable ? "retry" : "final"}`),
      cancel: async (turnId: string) => calls.push(`cancel ${turnId}`),
    }),
  };
}

test("a delivered turn is marked delivered with every message it carried", async () => {
  const r = recorder({});
  const summary = await dispatchTurns(r.deps([delivery({}, [message("m1"), message("m2")])]));
  assert.deepEqual(r.calls, ["deliver turn-1", "delivered turn-1 [m1,m2]"]);
  assert.deepEqual(summary, { claimed: 1, delivered: 1, failed: 0, empty: 0 });
});

test("a failed delivery is recorded with whether it may be retried", async () => {
  const r = recorder({
    "turn-1": { ok: false, error: "503", retryable: true },
    "turn-2": { ok: false, error: "404", retryable: false },
  });
  const summary = await dispatchTurns(r.deps([delivery(), delivery({ id: "turn-2" })]));
  assert.ok(r.calls.includes("failed turn-1 retry"));
  assert.ok(r.calls.includes("failed turn-2 final"));
  assert.equal(summary.failed, 2);
});

test("a start whose messages were all deleted is cancelled, never delivered", async () => {
  const r = recorder({});
  await dispatchTurns(r.deps([delivery({}, [])]));
  assert.deepEqual(r.calls, ["cancel turn-1"]);
});

test("a redirect with nothing left to send just releases its claim", async () => {
  const r = recorder({});
  await dispatchTurns(r.deps([delivery({ status: "working" }, [])]));
  assert.deepEqual(r.calls, ["delivered turn-1 []"]);
});

test("one turn's crash doesn't stop the others", async () => {
  const r = recorder({ "turn-1": new Error("socket hang up") });
  const logged: string[] = [];
  const summary = await dispatchTurns({
    ...r.deps([delivery(), delivery({ id: "turn-2" })]),
    log: (line) => logged.push(line),
  });
  assert.ok(r.calls.includes("delivered turn-2 [message-1]"));
  assert.equal(summary.delivered, 1);
  assert.equal(summary.failed, 1);
  assert.equal(logged.length, 1);
});

test("an expired lease is extended while the run lives and redelivered once it's gone", async () => {
  const calls: string[] = [];
  const summary = await sweepExpiredTurns({
    claimExpired: async () => [
      turn({ id: "alive", status: "working" }),
      turn({ id: "gone", status: "working" }),
      turn({ id: "ended", status: "working" }),
    ],
    probe: async (t) =>
      t.id === "alive" ? "alive" : t.id === "ended" ? { ended: "done", error: null } : "gone",
    extend: async (id) => calls.push(`extend ${id}`),
    redeliver: async (t) => calls.push(`redeliver ${t.id}`),
    complete: async (t, ended) => calls.push(`complete ${t.id} ${ended.ended}`),
  });
  assert.deepEqual(calls.sort(), ["complete ended done", "extend alive", "redeliver gone"]);
  assert.deepEqual(summary, { probed: 3, alive: 1, redelivered: 1, completed: 1, failed: 0 });
});
