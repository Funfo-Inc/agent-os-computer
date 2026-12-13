import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import type { RuntimeRunProbe } from "./background-runs-reconcile";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

type Call = { table: string; filters: [string, ...unknown[]][] };
const filter = (call: Call, name: string, column: string) =>
  call.filters.find(([method, col]) => method === name && col === column)?.[2];

// A query builder that records each chained filter and answers from the
// tables below when awaited.
let answer: (call: Call) => unknown = () => [];
function fakeAdmin() {
  return {
    from(table: string) {
      const call: Call = { table, filters: [] };
      const builder: Record<string | symbol, unknown> = new Proxy(
        {},
        {
          get(_, prop) {
            if (prop === "then") {
              return (ok: (value: unknown) => unknown, fail: (error: unknown) => unknown) =>
                Promise.resolve({ data: answer(call), error: null }).then(ok, fail);
            }
            return (...args: unknown[]) => {
              call.filters.push([String(prop), ...args]);
              return builder;
            };
          },
        },
      );
      return builder;
    },
  };
}

const probes = new Map<string, RuntimeRunProbe>();
const probeOrder: string[] = [];
const closed: { runId: string; status: string; lastError: string | null }[] = [];
const reconciled: string[] = [];
const released: { id: string; message: string }[] = [];
stub("./background-runs-reconcile", {
  ACTIVE_RUN_STATUSES: ["queued", "running", "waiting_approval"],
  probeRuntimeRun: async ({ runtimeRunId }: { runtimeRunId: string }) => {
    probeOrder.push(runtimeRunId);
    return probes.get(runtimeRunId) ?? { kind: "unreachable" };
  },
  closeActiveRun: async (_admin: unknown, runId: string, outcome: { status: string; lastError: string | null }) => {
    closed.push({ runId, ...outcome });
    return true;
  },
});
stub("../supabase/server", { supabaseAdmin: fakeAdmin });
stub("../tasks/background-run-reconcile", {
  reconcileTaskTicketRunById: async (_admin: unknown, runId: string) => {
    reconciled.push(runId);
    return true;
  },
});
stub("../tasks/run-due-agent-tickets", {
  releaseOrphanedTicketLock: async (_admin: unknown, ticket: { id: string }, message: string) => {
    released.push({ id: ticket.id, message });
    return true;
  },
});

test("a quiet run closes only on an answer that proves it is over", async () => {
  const { staleRunVerdict, MISSING_RUN_ERROR, ASLEEP_RUN_ERROR } = await import("./stale-run-sweep");
  assert.deepEqual(staleRunVerdict({ kind: "run", status: "running", lastError: null, progress: "Reading" }), {
    close: false,
  });
  assert.deepEqual(staleRunVerdict({ kind: "run", status: "waiting_approval", lastError: null, progress: null }), {
    close: false,
  });
  assert.deepEqual(staleRunVerdict({ kind: "run", status: "failed", lastError: "boom", progress: null }), {
    close: true,
    status: "failed",
    lastError: "boom",
  });
  assert.deepEqual(
    staleRunVerdict({ kind: "run", status: "succeeded", lastError: null, progress: null, finishedAt: "2026-10-22T11:30:00Z" }),
    { close: true, status: "succeeded", lastError: null, finishedAt: "2026-10-22T11:30:00Z" },
    "closing an hour late still records when the run really ended",
  );
  assert.deepEqual(staleRunVerdict({ kind: "missing" }), { close: true, status: "failed", lastError: MISSING_RUN_ERROR });
  assert.deepEqual(staleRunVerdict({ kind: "asleep" }), { close: true, status: "failed", lastError: ASLEEP_RUN_ERROR });
  assert.deepEqual(staleRunVerdict({ kind: "unreachable" }), { close: false }, "no answer is not an answer");
});

test("the error texts read as failures worth retrying", async () => {
  const { MISSING_RUN_ERROR, ASLEEP_RUN_ERROR } = await import("./stale-run-sweep");
  // planRunRetry treats these words as permanent; a lost run is not.
  for (const text of [MISSING_RUN_ERROR, ASLEEP_RUN_ERROR]) {
    assert.doesNotMatch(text, /api.?key|authenticat|unauthoriz|forbidden|not found|does not exist|invalid_request/i);
    assert.doesNotMatch(text, /runtime/i, "people read this; it says agent computer");
  }
});

test("a locked task is released only when no live run is left to free it", async () => {
  const { lockedTicketVerdict } = await import("./stale-run-sweep");
  assert.equal(lockedTicketVerdict(null), "release", "the enqueue died before a run row");
  assert.equal(lockedTicketVerdict({ status: "running", reconciled: false }), "keep");
  assert.equal(lockedTicketVerdict({ status: "queued", reconciled: false }), "keep");
  assert.equal(lockedTicketVerdict({ status: "failed", reconciled: false }), "reconcile");
  assert.equal(lockedTicketVerdict({ status: "succeeded", reconciled: true }), "release");
});

test("one pass closes the runs that are over, then frees the locks nothing else will", async () => {
  const { sweepStaleRuns, MISSING_RUN_ERROR, ORPHANED_LOCK_MESSAGE, STALE_RUN_MS, ORPHANED_LOCK_MS } = await import(
    "./stale-run-sweep"
  );
  const now = Date.parse("2026-10-22T12:00:00Z");
  const lockedAt = new Date(now - 40 * 60_000).toISOString();
  probes.set("rt-done", {
    kind: "run",
    status: "failed",
    lastError: "Provided authentication token is expired.",
    progress: null,
  });
  probes.set("rt-gone", { kind: "missing" });
  probes.set("rt-long", { kind: "run", status: "running", lastError: null, progress: "Still reading" });
  const calls: Call[] = [];
  answer = (call) => {
    calls.push(call);
    if (call.table === "background_agent_runs" && filter(call, "in", "status")) {
      return [
        { id: "run-done", tenant_id: "t1", runtime_run_id: "rt-done" },
        { id: "run-gone", tenant_id: "t1", runtime_run_id: "rt-gone" },
        { id: "run-long", tenant_id: "t2", runtime_run_id: "rt-long" },
        { id: "run-dark", tenant_id: "t3", runtime_run_id: "rt-dark" },
      ];
    }
    if (call.table === "task_tickets") {
      return ["no-run", "finished", "working", "stray"].map((id) => ({
        id,
        tenant_id: "t1",
        trigger_kind: "schedule",
        cron: "0 23 * * *",
        last_run_at: lockedAt,
        assignee_agent_id: "agent",
      }));
    }
    const ticket = filter(call, "eq", "task_ticket_id");
    if (ticket === "finished") return [{ id: "run-finished", status: "failed", metadata: { task_ticket: {} } }];
    if (ticket === "working") return [{ id: "run-working", status: "running", metadata: {} }];
    if (ticket === "stray") {
      return [{ id: "run-stray", status: "succeeded", metadata: { task_ticket: { reconciled_at: lockedAt } } }];
    }
    return [];
  };

  const result = await sweepStaleRuns(now);

  const runQuery = calls.find((call) => call.table === "background_agent_runs" && filter(call, "in", "status"))!;
  assert.equal(filter(runQuery, "lt", "updated_at"), new Date(now - STALE_RUN_MS).toISOString());
  const lockQuery = calls.find((call) => call.table === "task_tickets")!;
  assert.equal(filter(lockQuery, "eq", "run_status"), "running");
  assert.equal(filter(lockQuery, "lt", "last_run_at"), new Date(now - ORPHANED_LOCK_MS).toISOString());

  assert.deepEqual(
    closed.map((c) => [c.runId, c.status, c.lastError]),
    [
      ["run-done", "failed", "Provided authentication token is expired."],
      ["run-gone", "failed", MISSING_RUN_ERROR],
    ],
    "a run still going and one that can't be reached are both left alone",
  );
  assert.ok(
    probeOrder.indexOf("rt-done") < probeOrder.indexOf("rt-gone"),
    "one tenant's runs are asked about one after another",
  );
  assert.deepEqual(reconciled, ["run-finished"]);
  assert.deepEqual(
    released.map((r) => r.id).sort(),
    ["no-run", "stray"],
  );
  assert.equal(released[0]?.message, ORPHANED_LOCK_MESSAGE);
  // A run row counts for the lock only if it was created after the lock was taken.
  const runLookup = calls.find((call) => filter(call, "eq", "task_ticket_id") === "no-run")!;
  assert.equal(filter(runLookup, "eq", "trigger_kind"), "task_ticket");
  assert.equal(filter(runLookup, "gte", "created_at"), new Date(Date.parse(lockedAt) - 60_000).toISOString());
  assert.deepEqual(result, { probed: 4, closed: 2, locks: 4, reconciled: 1, released: 2 });
});
