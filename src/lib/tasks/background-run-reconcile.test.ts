import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

// `background-run-reconcile` pulls in server-only modules (runtime client,
// supabase server helper). Stub the `server-only` guard the same way the
// repo's probe scripts do so the module is importable under `node --test`.
const require = createRequire(import.meta.url);
const serverOnlyPath = require.resolve("server-only");
require.cache[serverOnlyPath] = {
  id: serverOnlyPath,
  filename: serverOnlyPath,
  loaded: true,
  exports: {},
  children: [],
  paths: [],
} as unknown as NodeModule;

// `createInboxNotifications` reads `serverEnv()` after inserting, to decide
// whether to send notification email. Placeholders keep that lookup quiet —
// no RESEND_* here, so the fan-out returns before touching the network.
for (const [key, value] of Object.entries({
  RUNTIME_GATEWAY_SECRET: "test-secret",
  NEXT_PUBLIC_SUPABASE_URL: "https://test.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
  R2_ACCOUNT_ID: "test",
  R2_ACCESS_KEY_ID: "test",
  R2_SECRET_ACCESS_KEY: "test",
  R2_BUCKET: "test",
  OPENAI_API_KEY: "test",
})) {
  process.env[key] ||= value;
}

// Type-only: importing the value here would run the module before the stub.
import type { reconcileTaskTicketRun as ReconcileTaskTicketRun } from "@/lib/tasks/background-run-reconcile";

type Admin = Parameters<typeof ReconcileTaskTicketRun>[0];
type RunRow = Parameters<typeof ReconcileTaskTicketRun>[1];

async function loadReconcile(): Promise<typeof ReconcileTaskTicketRun> {
  const mod = await import("@/lib/tasks/background-run-reconcile");
  return mod.reconcileTaskTicketRun;
}

type Row = Record<string, unknown>;
type Store = Record<string, Row[]>;

/**
 * Enough of the supabase-js query builder for this module: chained `eq`,
 * the JSON-path `filter` the reconcile claim depends on, and `maybeSingle`.
 * `update` returns only the rows its filters actually matched — that is the
 * whole point of the test, since the claim's conditional update is what
 * serializes concurrent reconcilers.
 */
function fakeAdmin(store: Store, failUpdateOn?: string) {
  const counters: Record<string, number> = {};
  const nextId = (table: string) => `${table}-${(counters[table] = (counters[table] ?? 0) + 1)}`;

  class Query {
    private readonly tests: Array<(row: Row) => boolean> = [];
    constructor(
      private readonly table: string,
      private readonly op: "select" | "update" | "insert" | "delete",
      private readonly payload?: Row | Row[],
    ) {}

    eq(column: string, value: unknown) {
      this.tests.push((row) => row[column] === value);
      return this;
    }
    is(column: string, value: unknown) {
      this.tests.push((row) => (row[column] ?? null) === value);
      return this;
    }
    in(column: string, values: unknown[]) {
      this.tests.push((row) => values.includes(row[column]));
      return this;
    }
    gte(column: string, value: unknown) {
      // ISO timestamps compare correctly as strings — all the fake needs.
      this.tests.push(
        (row) => typeof row[column] === "string" && (row[column] as string) >= (value as string),
      );
      return this;
    }
    filter(path: string, op: string, value: unknown) {
      assert.equal(op, "is", "fake only implements `is` filters");
      assert.equal(value, null);
      this.tests.push((row) => jsonPath(row, path) === null);
      return this;
    }
    select() {
      return this;
    }
    order() {
      return this;
    }
    async maybeSingle() {
      const { data, error } = await this.run();
      return { data: data[0] ?? null, error };
    }
    then<T>(resolve: (value: { data: Row[]; error: { message: string } | null }) => T) {
      return this.run().then(resolve);
    }

    private async run(): Promise<{ data: Row[]; error: { message: string } | null }> {
      // A tick per query: without it the two reconcilers would run to
      // completion one after the other and never actually interleave.
      await Promise.resolve();
      const rows = (store[this.table] ??= []);
      const matched = rows.filter((row) => this.tests.every((check) => check(row)));
      if (this.op === "select") return { data: matched, error: null };
      if (this.op === "update") {
        if (this.table === failUpdateOn) return { data: [], error: { message: "boom" } };
        for (const row of matched) Object.assign(row, this.payload as Row);
        return { data: matched, error: null };
      }
      if (this.op === "delete") {
        store[this.table] = rows.filter((row) => !matched.includes(row));
        return { data: matched, error: null };
      }
      const inserted = (Array.isArray(this.payload) ? this.payload : [this.payload!]).map(
        (row) => ({ id: nextId(this.table), ...row }),
      );
      rows.push(...inserted);
      return { data: inserted, error: null };
    }
  }

  return {
    from(table: string) {
      return {
        select: () => new Query(table, "select"),
        update: (payload: Row) => new Query(table, "update", payload),
        insert: (payload: Row | Row[]) => new Query(table, "insert", payload),
        delete: () => new Query(table, "delete"),
      };
    },
  } as unknown as Admin;
}

/** Resolve `metadata->task_ticket->>reconciled_at` against a plain object. */
function jsonPath(row: Row, path: string): unknown {
  let cursor: unknown = row;
  for (const segment of path.split(/->>?/)) {
    if (cursor === null || typeof cursor !== "object") return null;
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  return cursor ?? null;
}

function seed(): { store: Store; run: RunRow } {
  const store: Store = {
    background_agent_runs: [
      {
        id: "run-1",
        tenant_id: "tenant-1",
        task_ticket_id: "ticket-1",
        status: "failed",
        created_at: "2026-08-05T14:00:05.000Z",
        metadata: { task_ticket: { cron: "0 14 * * *", trigger_kind: "schedule" } },
      },
    ],
    task_tickets: [
      {
        id: "ticket-1",
        tenant_id: "tenant-1",
        title: "Daily brief",
        project_id: null,
        status: "in_progress",
        trigger_kind: "schedule",
        cron: "0 14 * * *",
        watch_last_seen_at: null,
        created_by: "user-1",
        assignee_user_id: null,
      },
    ],
    task_ticket_assignees: [],
    task_comments: [],
    inbox_notifications: [],
  };
  // `failed` keeps the reconcile off the network: only a succeeded run reads
  // the runtime event log for its summary.
  const run = {
    id: "run-1",
    tenant_id: "tenant-1",
    agent_id: "agent-1",
    task_ticket_id: "ticket-1",
    status: "failed",
    completed_at: "2026-08-05T14:05:40.000Z",
    updated_at: "2026-08-05T14:05:40.000Z",
    last_error: "Agent run failed.",
    metadata: { task_ticket: { cron: "0 14 * * *", trigger_kind: "schedule" } },
    runtime_run_id: "runtime-1",
  } as unknown as RunRow;
  return { store, run };
}

test("concurrent reconcilers post the completion comment exactly once", async () => {
  const reconcileTaskTicketRun = await loadReconcile();
  const { store, run } = seed();
  const admin = fakeAdmin(store);

  // Both observers hold the same pre-reconcile snapshot of the run — the
  // stream drain and the UI-triggered probe both read it before either wrote.
  const [first, second] = await Promise.all([
    reconcileTaskTicketRun(admin, run),
    reconcileTaskTicketRun(admin, run),
  ]);

  assert.deepEqual([first, second].filter(Boolean).length, 1, "exactly one reconcile wins");
  assert.equal(store.task_comments.length, 1);
  assert.equal(store.inbox_notifications.length, 1);
  assert.equal(store.inbox_notifications[0].user_id, "user-1");
});

test("task notifications carry project membership for standalone and project task labels", async () => {
  const reconcileTaskTicketRun = await loadReconcile();
  const { notifyTaskMention } = await import("@/lib/tasks/notifications");
  for (const projectId of [null, "project-1"]) {
    const { store, run } = seed();
    store.task_tickets[0].project_id = projectId;
    const admin = fakeAdmin(store);
    await reconcileTaskTicketRun(admin, run);
    await notifyTaskMention({
      admin,
      tenantId: "tenant-1",
      ticketId: "ticket-1",
      addedUserIds: ["user-2"],
      actorUserId: "user-1",
    });
    assert.deepEqual(
      store.inbox_notifications.map((row) => [row.kind, (row.payload as Row).projectId]),
      [["task_comment_created", projectId], ["task_mentioned", projectId]],
    );
  }
});

test("the notification about a run says how it ended and which chat it ran in", async () => {
  const reconcileTaskTicketRun = await loadReconcile();
  const { store, run } = seed();
  await reconcileTaskTicketRun(fakeAdmin(store), { ...run, session_id: "session-1" } as RunRow);

  const payload = store.inbox_notifications[0].payload as Row;
  // The Inbox opens the run's own chat from these two (docs/tasks.md).
  assert.equal(payload.runStatus, "failed");
  assert.equal(payload.runSessionId, "session-1");
  // What the Inbox shows under the task's name is the error, not the sentence
  // that says a run failed.
  assert.equal(payload.preview, "Agent run failed.");
});

test("a run that already reconciled is left alone", async () => {
  const reconcileTaskTicketRun = await loadReconcile();
  const { store, run } = seed();
  const reconciled = {
    ...run,
    metadata: { task_ticket: { cron: "0 14 * * *", reconciled_at: "2026-08-05T14:05:47.943Z" } },
  } as typeof run;

  assert.equal(await reconcileTaskTicketRun(fakeAdmin(store), reconciled), false);
  assert.equal(store.task_comments.length, 0);
});

test("a failed ticket update releases the claim so a later observer retries", async () => {
  const reconcileTaskTicketRun = await loadReconcile();
  const { store, run } = seed();

  assert.equal(await reconcileTaskTicketRun(fakeAdmin(store, "task_tickets"), run), false);
  assert.equal(store.task_comments.length, 0);
  const claimed = store.background_agent_runs[0].metadata as { task_ticket: Row };
  assert.equal(claimed.task_ticket.reconciled_at, undefined, "claim was handed back");

  // The retry (no forced failure) now goes through and posts once.
  assert.equal(await reconcileTaskTicketRun(fakeAdmin(store), run), true);
  assert.equal(store.task_comments.length, 1);
});

// ---------------------------------------------------------------------------
// Transient-failure retry
// ---------------------------------------------------------------------------

/** Seed a failed-run attempt row so the retry planner's window count sees it. */
function attemptRow(id: string, createdAt: string, status = "failed"): Row {
  return {
    id,
    tenant_id: "tenant-1",
    task_ticket_id: "ticket-1",
    status,
    created_at: createdAt,
    metadata: {},
  };
}

test("a transient failure schedules a backoff retry, not the next occurrence", async () => {
  const reconcileTaskTicketRun = await loadReconcile();
  const { store, run } = seed();

  assert.equal(await reconcileTaskTicketRun(fakeAdmin(store), run), true);

  const ticket = store.task_tickets[0];
  assert.equal(ticket.run_status, "pending");
  // completedAt 14:05:40 + 5 min first-retry backoff, NOT tomorrow's 14:00.
  assert.equal(ticket.start_at, "2026-08-05T14:10:40.000Z");
  assert.match(String(store.task_comments[0].body), /Retrying at 2026-08-05T14:10:40\.000Z \(attempt 2 of 4\)/);
});

test("later failures back off longer, and the budget exhausts to the next occurrence", async () => {
  const reconcileTaskTicketRun = await loadReconcile();

  // Third failure in the window → the last backoff step (30 min).
  {
    const { store, run } = seed();
    store.background_agent_runs.push(
      attemptRow("run-a", "2026-08-05T14:00:06.000Z"),
      attemptRow("run-b", "2026-08-05T14:00:07.000Z"),
    );
    assert.equal(await reconcileTaskTicketRun(fakeAdmin(store), run), true);
    assert.equal(store.task_tickets[0].start_at, "2026-08-05T14:35:40.000Z");
    assert.match(String(store.task_comments[0].body), /attempt 4 of 4/);
  }

  // Fourth failure → budget spent → fall back to tomorrow's occurrence.
  {
    const { store, run } = seed();
    store.background_agent_runs.push(
      attemptRow("run-a", "2026-08-05T14:00:06.000Z"),
      attemptRow("run-b", "2026-08-05T14:00:07.000Z"),
      // A stuck-queued enqueue attempt consumes budget too.
      attemptRow("run-c", "2026-08-05T14:00:08.000Z", "queued"),
    );
    assert.equal(await reconcileTaskTicketRun(fakeAdmin(store), run), true);
    assert.equal(store.task_tickets[0].run_status, "pending");
    assert.equal(store.task_tickets[0].start_at, "2026-08-06T14:00:00.000Z");
    assert.match(String(store.task_comments[0].body), /Next run scheduled for 2026-08-06T14:00:00\.000Z/);
  }
});

test("failures outside the window don't count against the retry budget", async () => {
  const reconcileTaskTicketRun = await loadReconcile();
  const { store, run } = seed();
  // Yesterday's failed occurrence — more than RUN_RETRY_WINDOW_MS ago.
  store.background_agent_runs.push(
    attemptRow("run-old-1", "2026-08-04T14:00:05.000Z"),
    attemptRow("run-old-2", "2026-08-04T14:05:06.000Z"),
    attemptRow("run-old-3", "2026-08-04T14:20:07.000Z"),
  );

  assert.equal(await reconcileTaskTicketRun(fakeAdmin(store), run), true);
  assert.equal(store.task_tickets[0].start_at, "2026-08-05T14:10:40.000Z", "still the first retry");
});

test("a permanent error skips the retry and reschedules the next occurrence", async () => {
  const reconcileTaskTicketRun = await loadReconcile();
  const { store, run } = seed();
  const permanent = {
    ...run,
    last_error: "Incorrect API key provided: sk-****",
  } as typeof run;

  assert.equal(await reconcileTaskTicketRun(fakeAdmin(store), permanent), true);
  assert.equal(store.task_tickets[0].start_at, "2026-08-06T14:00:00.000Z");
  assert.match(String(store.task_comments[0].body), /Next run scheduled/);
});

test("a retry that would crowd the next occurrence is dropped for a tight cron", async () => {
  const reconcileTaskTicketRun = await loadReconcile();
  const { store, run } = seed();
  store.task_tickets[0].cron = "*/30 * * * *";

  assert.equal(await reconcileTaskTicketRun(fakeAdmin(store), run), true);
  // Next occurrence (14:30) minus the 30-min margin covers any retry slot —
  // the next firing IS the retry.
  assert.equal(store.task_tickets[0].start_at, "2026-08-05T14:30:00.000Z");
  assert.match(String(store.task_comments[0].body), /Next run scheduled/);
});

test("a one-shot schedule ticket retries a transient failure instead of dying", async () => {
  const reconcileTaskTicketRun = await loadReconcile();
  const { store, run } = seed();
  store.task_tickets[0].cron = null;

  assert.equal(await reconcileTaskTicketRun(fakeAdmin(store), run), true);
  assert.equal(store.task_tickets[0].run_status, "pending");
  assert.equal(store.task_tickets[0].start_at, "2026-08-05T14:10:40.000Z");

  // Once the budget is spent there is no occurrence to fall back to: failed.
  const { store: spent, run: spentRun } = seed();
  spent.task_tickets[0].cron = null;
  spent.background_agent_runs.push(
    attemptRow("run-a", "2026-08-05T14:00:06.000Z"),
    attemptRow("run-b", "2026-08-05T14:00:07.000Z"),
    attemptRow("run-c", "2026-08-05T14:00:08.000Z"),
  );
  assert.equal(await reconcileTaskTicketRun(fakeAdmin(spent), spentRun), true);
  assert.equal(spent.task_tickets[0].run_status, "failed");
});

test("cancelled and paused tickets never retry", async () => {
  const reconcileTaskTicketRun = await loadReconcile();

  // Cancelled run → skipped + next occurrence, exactly as before.
  {
    const { store, run } = seed();
    const cancelled = { ...run, status: "cancelled", last_error: null } as typeof run;
    assert.equal(await reconcileTaskTicketRun(fakeAdmin(store), cancelled), true);
    assert.equal(store.task_tickets[0].start_at, "2026-08-06T14:00:00.000Z");
    assert.match(String(store.task_comments[0].body), /cancelled/);
  }

  // Backlog ticket (schedule paused) → occurrence bookkeeping only, no retry.
  {
    const { store, run } = seed();
    store.task_tickets[0].status = "backlog";
    assert.equal(await reconcileTaskTicketRun(fakeAdmin(store), run), true);
    assert.equal(store.task_tickets[0].start_at, "2026-08-06T14:00:00.000Z");
  }
});

// ---------------------------------------------------------------------------
// Error extraction & classification
// ---------------------------------------------------------------------------

const OPENAI_ENVELOPE =
  '{"type":"error","sequence_number":2,"error":{"type":"service_unavailable_error","code":"server_is_overloaded","message":"Our servers are currently overloaded. Please try again later.","param":null}}';

test("isRetryableRunError: unknown and infra errors retry, configuration errors don't", async () => {
  const { isRetryableRunError } = await import("@/lib/tasks/background-run-reconcile");
  assert.equal(isRetryableRunError(null), true, "no diagnostics — presumed transient");
  assert.equal(isRetryableRunError("service_unavailable_error/server_is_overloaded: overloaded"), true);
  assert.equal(isRetryableRunError("Mastra runtime returned 503: no healthy upstream"), true);
  assert.equal(isRetryableRunError("rate_limit_exceeded: slow down"), true);
  assert.equal(isRetryableRunError("Incorrect API key provided"), false);
  assert.equal(isRetryableRunError("insufficient_quota: check your billing"), false);
  assert.equal(isRetryableRunError("context_length_exceeded"), false);
  assert.equal(isRetryableRunError("agent not found"), false);
});

test("formatProviderError compacts a JSON envelope and passes plain text through", async () => {
  const { formatProviderError } = await import("@/lib/tasks/background-run-reconcile");
  assert.equal(
    formatProviderError(OPENAI_ENVELOPE),
    "service_unavailable_error/server_is_overloaded: Our servers are currently overloaded. Please try again later.",
  );
  assert.equal(formatProviderError("  plain failure text "), "plain failure text");
  assert.equal(formatProviderError("{not json"), "{not json");
});

test("extractRunErrorText finds the last error event in SSE payloads", async () => {
  const { extractRunErrorText } = await import("@/lib/tasks/background-run-reconcile");
  const frame = (data: Record<string, unknown>) =>
    `event: run-event\ndata: {"seq":7}\n\ndata: ${JSON.stringify(data)}\n\n`;
  const events = [
    { payload: frame({ type: "text-delta", payload: { text: "hi" } }) },
    {
      payload: frame({
        type: "error",
        runId: "r",
        from: "AGENT",
        payload: { type: "error", error: { message: "first (recovered)" } },
      }),
    },
    {
      payload: frame({
        type: "error",
        runId: "r",
        from: "AGENT",
        payload: { type: "error", error: { message: OPENAI_ENVELOPE } },
      }),
    },
  ];
  assert.equal(
    extractRunErrorText(events),
    "service_unavailable_error/server_is_overloaded: Our servers are currently overloaded. Please try again later.",
  );
  assert.equal(extractRunErrorText([{ payload: frame({ type: "text-end" }) }]), null);
});
