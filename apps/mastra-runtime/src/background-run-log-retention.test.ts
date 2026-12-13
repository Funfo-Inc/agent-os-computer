import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { pruneRunLogs, RUN_LOG_KEEP_DAYS, runLogKeepDaysFromEnv } from "./background-run-log-retention.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-11-15T12:00:00Z");

describe("run logs are deleted after a few days", () => {
  let root: string;
  let events: string;
  let runs: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mastra-runtime-run-log-retention-"));
    events = join(root, "data", "background-run-events");
    runs = join(root, "data", "background-runs");
    await mkdir(events, { recursive: true });
    await mkdir(runs, { recursive: true });
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  /** A run's log, last written `daysAgo` days before NOW, and its record when a status is given. */
  async function runLog(id: string, daysAgo: number, status?: string, bytes = 100): Promise<void> {
    const path = join(events, `${id}.ndjson`);
    await writeFile(path, "x".repeat(bytes));
    const at = new Date(NOW - daysAgo * DAY);
    await utimes(path, at, at);
    if (status) {
      await writeFile(join(runs, `${id}.json`), JSON.stringify({ version: 2, runId: id, status, eventSeq: 1 }));
    }
  }

  const remaining = async () => (await readdir(events)).sort();

  it("deletes a finished run's log once it is older than the window, and keeps newer ones", async () => {
    await runLog("old-done", 6, "succeeded", 1000);
    await runLog("old-failed", 30, "failed", 500);
    await runLog("recent", 4, "succeeded");
    await runLog("today", 0, "succeeded");

    const result = await pruneRunLogs(root, { keepDays: 5, now: NOW });

    assert.deepEqual(result, { files: 2, bytes: 1500, keptActive: 0 });
    assert.deepEqual(await remaining(), ["recent.ndjson", "today.ndjson"]);
    // The run records stay: only the logs go.
    assert.equal((await readdir(runs)).length, 4);
  });

  it("never deletes the log of a run that is not finished, however old", async () => {
    await runLog("waiting", 20, "waiting_approval");
    await runLog("running", 9, "running");
    await runLog("queued", 8, "queued");

    const result = await pruneRunLogs(root, { keepDays: 5, now: NOW });

    assert.deepEqual(result, { files: 0, bytes: 0, keptActive: 3 });
    assert.equal((await remaining()).length, 3);
  });

  it("deletes an old log whose run record is gone", async () => {
    await runLog("orphan", 10);

    assert.equal((await pruneRunLogs(root, { keepDays: 5, now: NOW })).files, 1);
    assert.deepEqual(await remaining(), []);
  });

  it("touches only run logs", async () => {
    await writeFile(join(events, "notes.txt"), "keep");
    await mkdir(join(events, "old-dir.ndjson"));
    const at = new Date(NOW - 30 * DAY);
    await utimes(join(events, "notes.txt"), at, at);

    assert.equal((await pruneRunLogs(root, { keepDays: 5, now: NOW })).files, 0);
    assert.deepEqual(await remaining(), ["notes.txt", "old-dir.ndjson"]);
  });

  it("does nothing on a computer with no runs yet", async () => {
    await rm(events, { recursive: true });

    assert.deepEqual(await pruneRunLogs(root, { now: NOW }), { files: 0, bytes: 0, keptActive: 0 });
  });

  it("keeps five days unless told otherwise, and never less than one", () => {
    assert.equal(RUN_LOG_KEEP_DAYS, 5);
    assert.equal(runLogKeepDaysFromEnv({}), 5);
    assert.equal(runLogKeepDaysFromEnv({ RUN_LOG_KEEP_DAYS: "3" }), 3);
    for (const bad of ["0", "-1", "1.5", "lots", "", "99999"]) {
      assert.equal(runLogKeepDaysFromEnv({ RUN_LOG_KEEP_DAYS: bad }), 5, bad);
    }
  });
});
