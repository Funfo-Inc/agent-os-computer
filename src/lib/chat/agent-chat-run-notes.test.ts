import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/types";

// The module is `server-only`; stub the guard the way the repo's other
// server-module tests do, then import dynamically.
const require = createRequire(import.meta.url);
const serverOnlyPath = require.resolve("server-only");
require.cache[serverOnlyPath] = {
  id: serverOnlyPath, filename: serverOnlyPath, loaded: true, exports: {}, children: [], paths: [],
} as unknown as NodeModule;

type Run = {
  tenant_id: string;
  session_id: string | null;
  trigger_kind: string;
  task_ticket_id: string | null;
  status: string;
  last_error: string | null;
  created_at: string;
};

const TENANT = "tenant-1";
const run = (over: Partial<Run>): Run => ({
  tenant_id: TENANT,
  session_id: "chat-1",
  trigger_kind: "chat",
  task_ticket_id: null,
  status: "succeeded",
  last_error: null,
  created_at: "2026-11-27T10:00:00.000Z",
  ...over,
});

const RUNS: Run[] = [
  run({ session_id: "web-ok" }),
  run({ session_id: "web-failed", status: "failed", last_error: "model   refused\nthe request", created_at: "2026-11-27T10:10:00.000Z" }),
  run({ session_id: "web-failed", status: "timeout", created_at: "2026-11-27T10:20:00.000Z" }),
  run({ session_id: "web-failed", status: "cancelled", created_at: "2026-11-27T10:30:00.000Z" }),
  run({ session_id: "web-failed", status: "failed", last_error: "from yesterday", created_at: "2026-11-26T10:00:00.000Z" }),
  run({ session_id: "task-run", trigger_kind: "task_ticket", task_ticket_id: "ticket-1" }),
  run({ session_id: "task-failed", trigger_kind: "task_ticket", task_ticket_id: "ticket-2", status: "failed", last_error: "x".repeat(900) }),
  // Another agent computer's run of a chat with the same id must never be read.
  run({ tenant_id: "tenant-2", session_id: "web-ok", status: "failed", last_error: "someone else's" }),
];
const TICKETS = [
  { tenant_id: TENANT, id: "ticket-1", title: "  Hourly chat review  " },
  { tenant_id: TENANT, id: "ticket-2", title: "" },
];

/** A stand-in that applies the filters `chatRunNotes` sends, and counts its queries. */
function fakeAdmin(runs: Run[] = RUNS) {
  const queries: Array<{ table: string; ids: number }> = [];
  const admin = {
    from(table: string) {
      let rows: Array<Record<string, unknown>> = table === "background_agent_runs" ? [...runs] : [...TICKETS];
      assert.ok(table === "background_agent_runs" || table === "task_tickets", table);
      const query = { table, ids: 0 };
      queries.push(query);
      const chain = {
        select: () => chain,
        eq(column: string, value: unknown) {
          rows = rows.filter((row) => row[column] === value);
          return chain;
        },
        in(column: string, values: unknown[]) {
          if (column === "session_id" || column === "id") query.ids = values.length;
          rows = rows.filter((row) => values.includes(row[column]));
          return chain;
        },
        not(column: string, operator: string, value: unknown) {
          if (operator === "is" && value === null) rows = rows.filter((row) => row[column] !== null);
          return chain;
        },
        gte(column: string, value: string) {
          rows = rows.filter((row) => String(row[column]) >= value);
          return chain;
        },
        lte(column: string, value: string) {
          rows = rows.filter((row) => String(row[column]) <= value);
          return chain;
        },
        order: () => chain,
        limit: () => chain,
        then(resolve: (value: { data: unknown[]; error: null }) => unknown) {
          return Promise.resolve({ data: rows, error: null }).then(resolve);
        },
      };
      return chain;
    },
  };
  return { admin: admin as unknown as SupabaseClient<Database>, queries };
}

const DAY = { from: "2026-11-27T00:00:00.000Z", to: "2026-11-28T00:00:00.000Z" };

test("a task's run is named, and a person's chat is not", async () => {
  const { chatRunNotes } = await import("./agent-chat-run-notes");
  const { admin } = fakeAdmin();
  const notes = await chatRunNotes(admin, { tenantId: TENANT, sessionIds: ["web-ok", "task-run", "task-failed"], ...DAY });
  assert.deepEqual(notes.get("task-run")?.task, { id: "ticket-1", title: "Hourly chat review" });
  // A task with no title still reads as a task.
  assert.deepEqual(notes.get("task-failed")?.task, { id: "ticket-2", title: null });
  assert.equal(notes.get("web-ok"), undefined);
});

test("replies that failed or timed out in the window are listed, newest first", async () => {
  const { chatRunNotes, FAILED_RUN_ERROR_MAX_CHARS } = await import("./agent-chat-run-notes");
  const { admin } = fakeAdmin();
  const notes = await chatRunNotes(admin, { tenantId: TENANT, sessionIds: ["web-ok", "web-failed", "task-failed"], ...DAY });
  // A reply a person stopped is not a failure, and yesterday's is outside the window.
  assert.deepEqual(notes.get("web-failed")?.failedRuns, [
    { at: "2026-11-27T10:20:00.000Z", status: "timeout", error: null },
    { at: "2026-11-27T10:10:00.000Z", status: "failed", error: "model refused the request" },
  ]);
  assert.equal(notes.get("web-failed")?.task, null);
  const long = notes.get("task-failed")?.failedRuns[0]?.error ?? "";
  assert.equal(long.length, FAILED_RUN_ERROR_MAX_CHARS + 1);
  assert.ok(long.endsWith("…"));
  // The other agent computer's failed run did not leak into this one's chat.
  assert.equal(notes.get("web-ok"), undefined);
});

test("with no window every failure of the listed chats counts, a few per chat at most", async () => {
  const { chatRunNotes, FAILED_RUNS_PER_CHAT } = await import("./agent-chat-run-notes");
  const many = Array.from({ length: 12 }, (_, i) =>
    run({ session_id: "flaky", status: "failed", last_error: `try ${i}`, created_at: `2026-11-27T10:${String(i).padStart(2, "0")}:00.000Z` }),
  );
  const { admin } = fakeAdmin([...RUNS, ...many]);
  const notes = await chatRunNotes(admin, { tenantId: TENANT, sessionIds: ["flaky", "web-failed"] });
  assert.equal(notes.get("flaky")?.failedRuns.length, FAILED_RUNS_PER_CHAT);
  assert.equal(notes.get("flaky")?.failedRuns[0]?.error, "try 11");
  assert.equal(notes.get("web-failed")?.failedRuns.length, 3);
});

test("no chats means no queries, and a long list is asked for in parts", async () => {
  const { chatRunNotes } = await import("./agent-chat-run-notes");
  const none = fakeAdmin();
  assert.equal((await chatRunNotes(none.admin, { tenantId: TENANT, sessionIds: [] })).size, 0);
  assert.equal(none.queries.length, 0);

  const big = fakeAdmin();
  const ids = [...Array.from({ length: 199 }, (_, i) => `chat-${i}`), "task-run", "task-run"];
  const notes = await chatRunNotes(big.admin, { tenantId: TENANT, sessionIds: ids });
  assert.equal(notes.get("task-run")?.task?.id, "ticket-1");
  const runQueries = big.queries.filter((query) => query.table === "background_agent_runs");
  // 200 distinct ids: two parts, each asked twice (task runs, failed replies).
  assert.equal(runQueries.length, 4);
  assert.ok(runQueries.every((query) => query.ids === 100));
});

test("a database error is an error, not an empty answer", async () => {
  const { chatRunNotes } = await import("./agent-chat-run-notes");
  const broken = {
    from() {
      const chain: Record<string, unknown> = {};
      for (const name of ["select", "eq", "in", "not", "gte", "lte", "order", "limit"]) chain[name] = () => chain;
      chain.then = (resolve: (value: { data: null; error: { message: string } }) => unknown) =>
        Promise.resolve({ data: null, error: { message: "connection reset" } }).then(resolve);
      return chain;
    },
  } as unknown as SupabaseClient<Database>;
  await assert.rejects(() => chatRunNotes(broken, { tenantId: TENANT, sessionIds: ["web-ok"] }), /connection reset/);
});
