import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";

import type { BatchCreateSpansArgs } from "@mastra/core/storage";
import { DuckDBConnection, ObservabilityStorageDuckDB } from "@mastra/duckdb";

import { listLiveTraces, listStaleRunningRoots } from "./observability-live-list.js";
import {
  clearSupersededAbandonedEnds,
  sweepStaleRootSpans,
  type StaleRootSpan,
} from "./observability-sweeper.js";

/**
 * Two layers.
 *
 * The cohort query runs against REAL DuckDB, because the thing that broke in
 * production was a query's memory appetite and nothing else reproduces that.
 * The decisive test seeds spans whose payloads dwarf the budget and asserts
 * the sweeper's cohort still lists — alongside a pinned demonstration that the
 * stock shape it replaced does NOT.
 *
 * The sweep itself uses a hand-rolled lister, since its job is only to turn a
 * cohort into synthetic close events.
 */

const SPAN_EVENTS_DDL = `
CREATE TABLE IF NOT EXISTS span_events (
  eventType VARCHAR NOT NULL,
  timestamp TIMESTAMP NOT NULL,
  traceId VARCHAR NOT NULL,
  spanId VARCHAR NOT NULL,
  parentSpanId VARCHAR,
  entityType VARCHAR,
  entityId VARCHAR,
  entityName VARCHAR,
  userId VARCHAR,
  resourceId VARCHAR,
  sessionId VARCHAR,
  threadId VARCHAR,
  requestContext JSON,
  name VARCHAR,
  spanType VARCHAR,
  isEvent BOOLEAN,
  endedAt TIMESTAMP,
  metadata JSON,
  input JSON,
  output JSON,
  error JSON
)`;

let db: DuckDBConnection;
let dir: string;

const v = (value: unknown) => DuckDBConnection.sqlValue(value);

/** One root span, optionally closed and/or errored, plus a child to ignore. */
async function seedRoot(input: {
  traceId: string;
  start: string;
  end?: string;
  error?: string;
  prompt?: unknown;
}): Promise<void> {
  const spanId = `${input.traceId}-root`;
  await db.execute(
    `INSERT INTO span_events
       (eventType, timestamp, traceId, spanId, parentSpanId, name, spanType, isEvent, input)
     VALUES ('start', TIMESTAMP '${input.start}', ${v(input.traceId)}, ${v(spanId)}, NULL,
             'agent run', 'agent_run', false,
             ${v(JSON.stringify(input.prompt ?? [{ role: "user", content: "hi" }]))})`,
  );
  if (input.end || input.error) {
    await db.execute(
      `INSERT INTO span_events
         (eventType, timestamp, traceId, spanId, parentSpanId, name, spanType, isEvent, endedAt, error)
       VALUES ('end', TIMESTAMP '${input.end ?? input.start}', ${v(input.traceId)}, ${v(spanId)}, NULL,
               'agent run', 'agent_run', false,
               ${input.end ? `TIMESTAMP '${input.end}'` : "NULL"}, ${v(input.error ?? null)})`,
    );
  }
  // A still-open CHILD span. The sweeper closes roots only, so this must never
  // appear in the cohort even though it looks just as abandoned.
  await db.execute(
    `INSERT INTO span_events
       (eventType, timestamp, traceId, spanId, parentSpanId, name, spanType, isEvent)
     VALUES ('start', TIMESTAMP '${input.start}', ${v(input.traceId)}, ${v(`${input.traceId}-child`)},
             ${v(spanId)}, 'model call', 'model_generation', false)`,
  );
}

const CUTOFF = new Date("2026-08-20T00:00:00.000Z");

describe("listStaleRunningRoots", () => {
  before(async () => {
    dir = await mkdtemp(join(tmpdir(), "obs-sweeper-"));
    db = new DuckDBConnection({ path: join(dir, "test.duckdb") });
    await db.execute(SPAN_EVENTS_DDL);
  });
  after(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await db.execute("DELETE FROM span_events");
  });

  test("returns only roots that are old, open, and error-free", async () => {
    await seedRoot({ traceId: "stale", start: "2026-08-19 09:00:00" });
    await seedRoot({ traceId: "closed", start: "2026-08-19 09:00:00", end: "2026-08-19 09:00:05" });
    await seedRoot({
      traceId: "errored",
      start: "2026-08-19 09:00:00",
      error: JSON.stringify({ message: "boom" }),
    });
    // Started after the cutoff — young enough to still be legitimately running.
    await seedRoot({ traceId: "young", start: "2026-08-21 09:00:00" });

    const rows = await listStaleRunningRoots(db, { cutoff: CUTOFF, limit: 100 });

    assert.deepEqual(
      rows.map((r) => r.traceId),
      ["stale"],
    );
    const only = rows[0]!;
    assert.equal(only.spanId, "stale-root");
    assert.equal(only.name, "agent run");
    assert.equal(only.spanType, "agent_run");
    assert.equal(only.isEvent, false);
    assert.equal(only.startedAt.toISOString(), "2026-08-19T09:00:00.000Z");
  });

  test("orders oldest-first and honours the batch limit", async () => {
    for (const [i, day] of ["17", "16", "18", "15"].entries()) {
      await seedRoot({ traceId: `t${i}-${day}`, start: `2026-08-${day} 09:00:00` });
    }
    const rows = await listStaleRunningRoots(db, { cutoff: CUTOFF, limit: 2 });
    // Oldest first, so the backlog drains in age order across ticks.
    assert.deepEqual(
      rows.map((r) => r.startedAt.toISOString().slice(0, 10)),
      ["2026-08-15", "2026-08-16"],
    );
  });

  test("lists the cohort under a budget the stock reconstruction cannot", async () => {
    // 24 abandoned roots carrying ~5 MB inputs — the OCR/Lark-Base shape that
    // makes a trace store expensive to aggregate.
    const huge = "x".repeat(5 * 1024 * 1024);
    for (let i = 0; i < 24; i++) {
      const hh = String(i + 1).padStart(2, "0");
      await seedRoot({
        traceId: `big${i}`,
        start: `2026-08-19 ${hh}:00:00`,
        prompt: { image: `${huge}-${i}` },
      });
    }
    // Production queries run against checkpointed data; dirty blocks are
    // exactly what a tight budget cannot evict.
    await db.execute("CHECKPOINT");
    try {
      // The production contract first: at the fleet's 512 MiB floor — the
      // budget taya's sweeper failed at every 30 minutes — the cohort lists.
      await db.execute("SET memory_limit = '512MiB'");
      const rows = await listStaleRunningRoots(db, { cutoff: CUTOFF, limit: 100 });
      assert.equal(rows.length, 24);
      // No payload ever leaves the query — the cohort is metadata only.
      for (const row of rows) {
        assert.equal(Object.hasOwn(row, "input"), false);
      }

      // Now the A/B, both at ONE budget, on identical data. 192 MiB rather
      // than 512 only so the fixture can stay at 24x5 MB instead of the
      // gigabytes taya's real store held; the ratio is what generalises.
      await db.execute("SET memory_limit = '192MiB'");
      assert.equal((await listStaleRunningRoots(db, { cutoff: CUTOFF, limit: 100 })).length, 24);

      // The disease itself, pinned: the payload-aggregating shape `listTraces`
      // uses and the sweeper used to inherit. If DuckDB ever makes this
      // affordable the rejection stops happening — the signal to revisit.
      await assert.rejects(
        db.query(`
          SELECT traceId, spanId,
                 arg_max(input, timestamp) FILTER (WHERE input IS NOT NULL) AS input,
                 arg_max(output, timestamp) FILTER (WHERE output IS NOT NULL) AS output
          FROM span_events
          WHERE eventType = 'start' AND parentSpanId IS NULL
          GROUP BY traceId, spanId
        `),
        /Out of Memory/i,
      );
    } finally {
      await db.execute("SET memory_limit = '512MiB'");
    }
  });
});

/** A process older than every span here, so only the threshold decides. */
const LONG_AGO = new Date("2026-01-01T00:00:00.000Z");

describe("sweepStaleRootSpans", () => {
  const root = (traceId: string): StaleRootSpan => ({
    traceId,
    spanId: `${traceId}-root`,
    name: "agent run",
    spanType: "agent_run",
    isEvent: false,
    startedAt: new Date("2026-08-19T09:00:00.000Z"),
  });

  test("appends one abandoned end event per stale root", async () => {
    const written: BatchCreateSpansArgs[] = [];
    const now = new Date("2026-08-20T10:00:00.000Z");

    const result = await sweepStaleRootSpans({
      listStaleRoots: async () => [root("a"), root("b")],
      storage: { batchCreateSpans: async (args) => void written.push(args) },
      now,
      processStartedAt: LONG_AGO,
      thresholdMs: 60 * 60_000,
      batch: 100,
    });

    assert.deepEqual(result, {
      scanned: 2,
      closed: 2,
      cutoff: new Date("2026-08-20T09:00:00.000Z"),
    });
    assert.equal(written.length, 1);
    const records = written[0]!.records;
    assert.equal(records.length, 2);
    const first = records[0]!;
    assert.equal(first.traceId, "a");
    assert.equal(first.spanId, "a-root");
    assert.equal(first.parentSpanId, null);
    assert.equal(first.endedAt, now);
    assert.equal((first.error as { id: string }).id, "ABANDONED");
    // The original start time is preserved, so the trace keeps its real duration.
    assert.deepEqual(first.startedAt, root("a").startedAt);
  });

  test("passes the batch size through as the query limit", async () => {
    const seen: { cutoff: Date; limit: number }[] = [];
    await sweepStaleRootSpans({
      listStaleRoots: async (args) => {
        seen.push(args);
        return [];
      },
      storage: { batchCreateSpans: async () => undefined },
      now: new Date("2026-08-20T10:00:00.000Z"),
      processStartedAt: LONG_AGO,
      thresholdMs: 60 * 60_000,
      batch: 7,
    });
    // Bounding in SQL, not after the fact, is the point: an unbounded cohort
    // on a large store is the cost this whole change exists to avoid.
    assert.deepEqual(seen, [{ cutoff: new Date("2026-08-20T09:00:00.000Z"), limit: 7 }]);
  });

  test("writes nothing when there is nothing stale", async () => {
    let called = false;
    const result = await sweepStaleRootSpans({
      listStaleRoots: async () => [],
      storage: {
        batchCreateSpans: async () => {
          called = true;
        },
      },
      processStartedAt: LONG_AGO,
      thresholdMs: 60 * 60_000,
      batch: 100,
    });
    assert.equal(result.closed, 0);
    assert.equal(called, false);
  });

  test("never closes a root this process started before the threshold", async () => {
    // 2026-11-23: an Agent Manager run started at 16:05 and waited on
    // two-hour hand-offs until 23:49. With a one-hour cutoff it was marked
    // abandoned at 17:33 while it worked.
    const seen: { cutoff: Date; limit: number }[] = [];
    const processStartedAt = new Date("2026-11-23T04:31:30.000Z");
    const result = await sweepStaleRootSpans({
      listStaleRoots: async (args) => {
        seen.push(args);
        return [];
      },
      storage: { batchCreateSpans: async () => undefined },
      now: new Date("2026-11-23T17:33:15.000Z"),
      processStartedAt,
      thresholdMs: 24 * 60 * 60_000,
      batch: 100,
    });
    // Only roots from before this process started are in the cohort.
    assert.deepEqual(seen, [{ cutoff: processStartedAt, limit: 100 }]);
    assert.deepEqual(result.cutoff, processStartedAt);
  });

  test("closes a root this process started once it passes the threshold", async () => {
    const seen: { cutoff: Date; limit: number }[] = [];
    await sweepStaleRootSpans({
      listStaleRoots: async (args) => {
        seen.push(args);
        return [];
      },
      storage: { batchCreateSpans: async () => undefined },
      now: new Date("2026-11-25T10:00:00.000Z"),
      processStartedAt: new Date("2026-11-20T00:00:00.000Z"),
      thresholdMs: 24 * 60 * 60_000,
      batch: 100,
    });
    // The process is older than the threshold, so the threshold is the cutoff.
    assert.deepEqual(seen, [{ cutoff: new Date("2026-11-24T10:00:00.000Z"), limit: 100 }]);
  });
});

describe("clearSupersededAbandonedEnds", () => {
  before(async () => {
    dir = await mkdtemp(join(tmpdir(), "obs-sweeper-repair-"));
    db = new DuckDBConnection({ path: join(dir, "test.duckdb") });
    await db.execute(SPAN_EVENTS_DDL);
  });
  after(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await db.execute("DELETE FROM span_events");
  });

  /**
   * What the sweeper's write lands as: its records go through a writer shaped
   * like the DuckDB store's `batchCreateSpans` (a `start` row and an `end` row
   * per record, the `end` stamped with `endedAt`), so the mark under test is
   * the one the sweeper really produces.
   */
  async function markAbandoned(traceId: string, at: string): Promise<void> {
    await sweepStaleRootSpans({
      listStaleRoots: async () => [
        {
          traceId,
          spanId: `${traceId}-root`,
          name: "agent run",
          spanType: "agent_run",
          isEvent: false,
          startedAt: new Date("2026-11-23T16:05:51.000Z"),
        },
      ],
      storage: {
        batchCreateSpans: async ({ records }) => {
          for (const r of records) {
            const startedAt = (r.startedAt as Date).toISOString();
            const endedAt = (r.endedAt as Date).toISOString();
            await db.execute(
              `INSERT INTO span_events
                 (eventType, timestamp, traceId, spanId, parentSpanId, name, spanType, isEvent)
               VALUES ('start', ${v(startedAt)}::TIMESTAMP, ${v(r.traceId)}, ${v(r.spanId)}, NULL,
                       ${v(r.name)}, ${v(r.spanType)}, false)`,
            );
            await db.execute(
              `INSERT INTO span_events
                 (eventType, timestamp, traceId, spanId, parentSpanId, name, spanType, isEvent, endedAt, error)
               VALUES ('end', ${v(endedAt)}::TIMESTAMP, ${v(r.traceId)}, ${v(r.spanId)}, NULL,
                       ${v(r.name)}, ${v(r.spanType)}, false, ${v(endedAt)}::TIMESTAMP,
                       ${v(JSON.stringify(r.error))})`,
            );
          }
        },
      },
      now: new Date(at),
      processStartedAt: LONG_AGO,
      thresholdMs: 60 * 60_000,
      batch: 100,
    });
  }

  /** The run's own end, as the exporter writes it when the run finishes. */
  async function realEnd(traceId: string, at: string, error?: unknown): Promise<void> {
    await db.execute(
      `INSERT INTO span_events
         (eventType, timestamp, traceId, spanId, parentSpanId, name, spanType, isEvent, endedAt, error)
       VALUES ('end', TIMESTAMP '${at}', ${v(traceId)}, ${v(`${traceId}-root`)}, NULL,
               'agent run', 'agent_run', false, TIMESTAMP '${at}',
               ${v(error === undefined ? null : JSON.stringify(error))})`,
    );
  }

  async function liveRow(traceId: string) {
    const { spans } = await listLiveTraces(db, {
      start: "2026-11-23T00:00:00.000Z",
      end: "2026-11-24T23:59:59.000Z",
      page: 0,
      perPage: 50,
      direction: "ASC",
    });
    return spans.find((span) => span.traceId === traceId);
  }

  /** The stock detail view's reconstruction of the root's error. */
  async function detailError(traceId: string): Promise<unknown> {
    const rows = await db.query<{ error: string | null }>(
      `SELECT arg_max(error, timestamp) FILTER (WHERE error IS NOT NULL) AS error
       FROM span_events WHERE traceId = ? AND spanId = ?`,
      [traceId, `${traceId}-root`],
    );
    const raw = rows[0]?.error ?? null;
    return raw == null ? null : JSON.parse(String(raw));
  }

  test("clears the mark on a run that ended after it, in every view", async () => {
    await seedRoot({ traceId: "long", start: "2026-11-23 16:05:51" });
    await markAbandoned("long", "2026-11-23T17:33:15.000Z");
    await realEnd("long", "2026-11-23 23:49:41.935");

    // The bug, pinned: before the repair the finished run still reads as failed.
    assert.equal((await liveRow("long"))?.status, "error");
    assert.equal((await detailError("long") as { id?: string } | null)?.id, "ABANDONED");

    assert.equal(await clearSupersededAbandonedEnds(db), 1);

    const row = await liveRow("long");
    assert.equal(row?.status, "success");
    assert.equal(row?.endedAt, "2026-11-23T23:49:41.935Z");
    assert.equal(row?.startedAt, "2026-11-23T16:05:51.000Z");
    assert.equal(await detailError("long"), null);
    // Idempotent: nothing is left to clear on the next tick.
    assert.equal(await clearSupersededAbandonedEnds(db), 0);
  });

  test("keeps the run's own failure when it ended after the mark", async () => {
    await seedRoot({ traceId: "failed", start: "2026-11-23 16:05:51" });
    await markAbandoned("failed", "2026-11-23T17:33:15.000Z");
    await realEnd("failed", "2026-11-23 19:00:00", { id: "MODEL_ERROR", message: "boom" });

    assert.equal(await clearSupersededAbandonedEnds(db), 1);
    assert.equal((await liveRow("failed"))?.status, "error");
    assert.equal((await detailError("failed") as { id?: string }).id, "MODEL_ERROR");
  });

  test("leaves a mark that no real end contradicts", async () => {
    // A crash: the run never ended, so the mark is the truth.
    await seedRoot({ traceId: "crashed", start: "2026-11-23 16:05:51" });
    await markAbandoned("crashed", "2026-11-23T17:33:15.000Z");

    assert.equal(await clearSupersededAbandonedEnds(db), 0);
    assert.equal((await liveRow("crashed"))?.status, "error");
    assert.equal((await detailError("crashed") as { id?: string }).id, "ABANDONED");
  });

  test("ignores errors that are not the sweeper's", async () => {
    await seedRoot({
      traceId: "own-error",
      start: "2026-11-23 16:05:51",
      end: "2026-11-23 16:10:00",
      error: JSON.stringify({ id: "TOOL_ERROR", message: "boom" }),
    });
    await realEnd("own-error", "2026-11-23 16:10:01");

    assert.equal(await clearSupersededAbandonedEnds(db), 0);
    assert.equal((await liveRow("own-error"))?.status, "error");
  });
});

describe("the sweeper against the real trace store", () => {
  let storeDir: string;
  let storeDb: DuckDBConnection;
  let store: ObservabilityStorageDuckDB;

  before(async () => {
    storeDir = await mkdtemp(join(tmpdir(), "obs-sweeper-store-"));
    storeDb = new DuckDBConnection({ path: join(storeDir, "observability.duckdb") });
    store = new ObservabilityStorageDuckDB({ db: storeDb });
    await store.init();
  });
  after(async () => {
    await rm(storeDir, { recursive: true, force: true });
  });

  const records = (r: Record<string, unknown>) =>
    ({ records: [r] }) as unknown as BatchCreateSpansArgs;

  const rootOf = async (traceId: string) =>
    (await store.getTrace({ traceId }))?.spans.find((span) => span.parentSpanId == null);

  test("the stock trace view of a long run that succeeded loses its Error", async () => {
    const traceId = "97651c9b7ff20aceb41aeb61f6c37fb0";
    const root = {
      traceId,
      spanId: "ae6a03308a58e139",
      parentSpanId: null,
      name: "agent run: 'agent-manager'",
      spanType: "agent_run",
      isEvent: false,
      startedAt: new Date("2026-11-23T16:05:51.108Z"),
      entityType: "agent",
      entityId: "agent-manager",
      entityName: "Agent Manager",
      input: [{ role: "user", content: "run rounds 3 to 6" }],
    };

    // The run starts; the exporter writes its root's start.
    await store.batchCreateSpans(records(root));
    // An hour and a half in, the old one-hour sweep marks it abandoned.
    await sweepStaleRootSpans({
      listStaleRoots: (args) => listStaleRunningRoots(storeDb, args),
      storage: store,
      now: new Date("2026-11-23T17:33:15.000Z"),
      processStartedAt: LONG_AGO,
      thresholdMs: 60 * 60_000,
      batch: 100,
    });
    // Six hours later the run finishes, and the exporter writes its real end.
    await store.batchCreateSpans(
      records({ ...root, endedAt: new Date("2026-11-23T23:49:41.935Z"), output: { text: "done" } }),
    );

    const before = await store.getTrace({ traceId });
    const beforeRoot = before?.spans.find((span) => span.parentSpanId == null);
    assert.equal((beforeRoot?.error as { id?: string } | null)?.id, "ABANDONED");

    assert.equal(await clearSupersededAbandonedEnds(storeDb), 1);

    const afterRepair = await store.getTrace({ traceId });
    const rootAfter = afterRepair?.spans.find((span) => span.parentSpanId == null);
    assert.equal(rootAfter?.error ?? null, null);
    assert.equal(new Date(rootAfter!.endedAt!).toISOString(), "2026-11-23T23:49:41.935Z");
    assert.equal(new Date(rootAfter!.startedAt).toISOString(), "2026-11-23T16:05:51.108Z");
    assert.deepEqual(rootAfter?.output, { text: "done" });
  });

  test("a tick closes what the last process left and leaves this one's long run alone", async () => {
    // The whole path on the real store: the cohort query, the cutoff and the
    // writer. This process started at 04:31; the tick runs at 18:03.
    const processStartedAt = new Date("2026-11-23T04:31:30.000Z");
    const now = new Date("2026-11-23T18:03:15.000Z");
    const root = (traceId: string, startedAt: string) => ({
      traceId,
      spanId: `${traceId}-root`,
      parentSpanId: null,
      name: "agent run: 'agent-manager'",
      spanType: "agent_run",
      isEvent: false,
      startedAt: new Date(startedAt),
      entityType: "agent",
      entityId: "agent-manager",
      entityName: "Agent Manager",
      input: [{ role: "user", content: "run rounds 3 to 6" }],
    });
    // Open when the process before this one died, 21 minutes before it started.
    const crashed = root("left-by-the-last-process", "2026-11-23T04:10:00.000Z");
    // Started by this process two hours ago, and still working.
    const working = root("still-working", "2026-11-23T16:05:51.108Z");
    await store.batchCreateSpans(records(crashed));
    await store.batchCreateSpans(records(working));

    const result = await sweepStaleRootSpans({
      listStaleRoots: (args) => listStaleRunningRoots(storeDb, args),
      storage: store,
      now,
      processStartedAt,
      thresholdMs: 24 * 60 * 60_000,
      batch: 100,
    });

    assert.equal(result.closed, 1);
    const crashedRoot = await rootOf(crashed.traceId);
    assert.equal((crashedRoot?.error as { id?: string } | null)?.id, "ABANDONED");
    assert.equal(new Date(crashedRoot!.endedAt!).toISOString(), now.toISOString());
    // Untouched: no end and no error, so it still reads as running.
    const workingRoot = await rootOf(working.traceId);
    assert.equal(workingRoot?.error ?? null, null);
    assert.equal(workingRoot?.endedAt ?? null, null);

    // The long run finishes. It was never marked, so there is nothing to repair
    // and it reads as a success; the crashed run keeps its mark.
    await store.batchCreateSpans(
      records({ ...working, endedAt: new Date("2026-11-23T23:49:41.935Z"), output: { text: "done" } }),
    );
    assert.equal(await clearSupersededAbandonedEnds(storeDb), 0);
    const finishedRoot = await rootOf(working.traceId);
    assert.equal(finishedRoot?.error ?? null, null);
    assert.equal(new Date(finishedRoot!.endedAt!).toISOString(), "2026-11-23T23:49:41.935Z");
    assert.equal(
      ((await rootOf(crashed.traceId))?.error as { id?: string } | null)?.id,
      "ABANDONED",
    );
  });
});
